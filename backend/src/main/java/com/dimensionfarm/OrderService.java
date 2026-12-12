package com.dimensionfarm;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;
import java.util.stream.Collectors;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

// Operations run within the farm transaction and share its row lock with inventory actions.
@Service
public class OrderService {
    private static final int BASE_CAPACITY = 6;
    private static final int INITIAL_ORDERS = 3;
    private static final int ARRIVAL_SECONDS = 60;
    private static final int QUALITY_POINTS_PER_GOLD = 20;

    private final JdbcClient jdbc;

    // 의뢰와 재고를 조회·변경할 DB 도구를 받는다.
    public OrderService(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // 새 의뢰가 생길 시각을 반영한 뒤 현재 주문서 목록을 만든다.
    public Board board(long farmId) {
        return readBoard(farmId, settleArrivals(farmId), null);
    }

    // 해당 농장의 진행 중인 의뢰를 수락 처리한다.
    public Board accept(long farmId, long orderId) {
        settleArrivals(farmId);
        requireOpen(farmId, orderId);
        jdbc.sql("""
                UPDATE player_orders SET accepted_at = COALESCE(accepted_at, statement_timestamp())
                WHERE id = :order
                """).param("order", orderId).update();
        return board(farmId);
    }

    // 해당 농장의 진행 중인 의뢰를 삭제하고 목록을 갱신한다.
    public Board abandon(long farmId, long orderId) {
        settleArrivals(farmId);
        requireOpen(farmId, orderId);
        jdbc.sql("DELETE FROM player_order_items WHERE order_id = :order")
                .param("order", orderId).update();
        jdbc.sql("DELETE FROM player_orders WHERE id = :order")
                .param("order", orderId).update();
        return board(farmId);
    }

    // 수락한 의뢰의 조건과 현재 재고를 다시 확인한 뒤 재고 차감과 보상 지급을 같은 트랜잭션에서 처리한다.
    public Board deliver(long farmId, long orderId, DeliveryRequest request) {
        settleArrivals(farmId);
        OrderRow order = requireOpen(farmId, orderId);
        if (!order.accepted()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Accept the order before delivery");
        }
        List<Requirement> requirements = readRequirements(orderId);
        Map<Long, List<Stock>> inventory = readHarvests(farmId);
        Plan plan;
        if (request.mode() == null) {
            plan = deliveryPlan(requirements, inventory, request.items());
        } else {
            if (request.items() != null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose one delivery mode");
            }
            plan = switch (request.mode()) {
                case "highest" -> automaticPlan(requirements, inventory, true);
                case "lowest" -> automaticPlan(requirements, inventory, false);
                default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown delivery mode");
            };
            if (plan == null) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Not enough eligible crops");
            }
        }

        for (Allocation item : plan.items()) {
            jdbc.sql("UPDATE inventory_items SET quantity = quantity - :quantity WHERE id = :id")
                    .param("quantity", item.quantity()).param("id", item.inventoryId()).update();
        }
        jdbc.sql("""
                UPDATE player_orders SET status = 'COMPLETED', completed_at = statement_timestamp(),
                    bonus_gold = :bonus WHERE id = :order
                """).param("order", orderId).param("bonus", plan.bonusGold()).update();
        long paid = order.rewardGold() + plan.bonusGold();
        jdbc.sql("UPDATE farms SET gold = gold + :paid WHERE id = :farm")
                .param("farm", farmId).param("paid", paid).update();
        return readBoard(farmId, settleArrivals(farmId), new Payout(order.title(), paid, plan.bonusGold()));
    }

    // 도감 보상으로 늘어난 칸까지 합쳐 의뢰를 몇 건 보관할 수 있는지 계산한다.
    private int capacity(long farmId) {
        return BASE_CAPACITY + jdbc.sql("""
                SELECT COALESCE(sum(r.extra_slots), 0) FROM catalog_claims c
                JOIN catalog_rewards r USING (required_count) WHERE c.farm_id = :farm
                """).param("farm", farmId).query(Integer.class).single();
    }

    // 의뢰판이 가득 차면 다음 생성 시각을 비운다. 자리가 생긴 시점부터 다시 한 주기를 기다린다.
    private OffsetDateTime settleArrivals(long farmId) {
        int capacity = capacity(farmId);
        BoardClock clock = jdbc.sql("SELECT order_board_started, next_order_at FROM farms WHERE id = :farm")
                .param("farm", farmId).query((rs, row) -> new BoardClock(
                        rs.getBoolean("order_board_started"), rs.getObject("next_order_at", OffsetDateTime.class)))
                .single();
        int active = jdbc.sql("SELECT count(*) FROM player_orders WHERE farm_id = :farm AND status = 'OPEN'")
                .param("farm", farmId).query(Integer.class).single();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        OffsetDateTime next = clock.nextAt();
        if (!clock.started()) {
            if (active < capacity) active += addOrders(farmId, Math.min(INITIAL_ORDERS, capacity - active));
            next = now.plusSeconds(ARRIVAL_SECONDS);
        } else if (next == null && active < capacity) {
            next = now.plusSeconds(ARRIVAL_SECONDS);
        }
        while (active < capacity && next != null && !next.isAfter(now)) {
            int count = Math.min(capacity - active, ThreadLocalRandom.current().nextInt(1, 4));
            int added = addOrders(farmId, count);
            active += added;
            if (added == 0) {
                next = now.plusSeconds(ARRIVAL_SECONDS);
                break;
            }
            next = next.plusSeconds(ARRIVAL_SECONDS);
        }
        if (active >= capacity) next = null;
        if (!clock.started() || !java.util.Objects.equals(next, clock.nextAt())) {
            jdbc.sql("UPDATE farms SET order_board_started = true, next_order_at = :next WHERE id = :farm")
                    .param("next", next).param("farm", farmId).update();
        }
        return next;
    }

    // 해금한 품종을 고려해 무작위 의뢰를 농장에 추가한다.
    private int addOrders(long farmId, int count) {
        return jdbc.sql("""
                WITH selected AS (
                    SELECT t.id, t.reward_gold
                    FROM order_templates t
                    WHERE NOT EXISTS (
                        SELECT 1 FROM player_orders o
                        WHERE o.farm_id = :farm AND o.status = 'OPEN' AND o.template_id = t.id
                    )
                    AND NOT EXISTS (
                        SELECT 1 FROM order_template_items i JOIN crop_types c ON c.id = i.crop_type_id
                        WHERE i.template_id = t.id AND NOT farm_unlocked(:farm, c)
                    )
                    ORDER BY random()
                    LIMIT :count
                ), created AS (
                    INSERT INTO player_orders (farm_id, template_id, reward_gold)
                    SELECT :farm, id, reward_gold FROM selected
                    RETURNING id, template_id
                ), requirements AS (
                    INSERT INTO player_order_items (order_id, crop_type_id, required_quantity, min_quality)
                    SELECT c.id, i.crop_type_id, i.required_quantity, i.min_quality
                    FROM created c JOIN order_template_items i ON i.template_id = c.template_id
                )
                SELECT count(*) FROM created
                """).param("farm", farmId).param("count", count).query(Integer.class).single();
    }

    // 의뢰가 이 농장 소유이며 아직 완료되지 않았는지 검사한다.
    private OrderRow requireOpen(long farmId, long orderId) {
        return jdbc.sql("""
                SELECT o.id, o.accepted_at IS NOT NULL AS accepted, o.reward_gold,
                       COALESCE(t.title, '수확물 납품') AS title, COALESCE(t.description, '') AS description
                FROM player_orders o LEFT JOIN order_templates t ON t.id = o.template_id
                WHERE o.farm_id = :farm AND o.id = :order AND o.status = 'OPEN'
                """).param("farm", farmId).param("order", orderId)
                .query(OrderRow.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Order not found"));
    }

    // 의뢰에 필요한 품종별 수량과 최소 품질을 조회한다.
    private List<Requirement> readRequirements(long orderId) {
        return jdbc.sql("""
                SELECT c.id AS crop_id, c.code, c.name, i.required_quantity AS quantity, i.min_quality
                FROM player_order_items i JOIN crop_types c ON c.id = i.crop_type_id
                WHERE i.order_id = :order ORDER BY c.id
                """).param("order", orderId).query(Requirement.class).list();
    }

    // 창고의 수확물을 품종별로 묶어 품질 순서대로 읽는다.
    private Map<Long, List<Stock>> readHarvests(long farmId) {
        return jdbc.sql("""
                SELECT id, crop_type_id AS crop_id, quantity, quality
                FROM inventory_items
                WHERE farm_id = :farm AND item_kind = 'HARVEST' AND quantity > 0
                ORDER BY quality
                """).param("farm", farmId).query(Stock.class).list().stream()
                .collect(Collectors.groupingBy(Stock::cropId));
    }

    // 재고는 품질 오름차순이다. 최고 품질 모드에서는 역순으로 훑고, 한 품목이라도 부족하면 전체 계획을 취소한다.
    private Plan automaticPlan(List<Requirement> requirements, Map<Long, List<Stock>> inventory,
                               boolean highestFirst) {
        if (requirements.isEmpty()) return null;
        List<Allocation> allocation = new ArrayList<>();
        long bonus = 0;
        for (Requirement item : requirements) {
            int remaining = item.quantity();
            List<Stock> stock = inventory.getOrDefault(item.cropId(), List.of());
            for (Stock batch : highestFirst ? stock.reversed() : stock) {
                if (batch.quality() < item.minQuality()) continue;
                int quantity = Math.min(remaining, batch.quantity());
                allocation.add(new Allocation(batch.id(), quantity));
                bonus += (long) quantity * bonusPerUnit(batch.quality());
                remaining -= quantity;
                if (remaining == 0) break;
            }
            if (remaining != 0) return null;
        }
        return new Plan(allocation, bonus);
    }

    // 수확물 한 개의 품질로 추가 지급할 골드를 계산한다.
    private static int bonusPerUnit(int quality) {
        return quality / QUALITY_POINTS_PER_GOLD;
    }

    // 직접 선택한 수량은 품종별로 합산하고 같은 재고 묶음을 두 번 지정했는지 별도로 확인한다.
    private Plan deliveryPlan(List<Requirement> requirements, Map<Long, List<Stock>> inventory,
                              List<DeliveryItem> selection) {
        if (selection == null || selection.isEmpty() || requirements.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select crops to deliver");
        }
        Map<String, Requirement> byCode = requirements.stream()
                .collect(Collectors.toMap(Requirement::code, item -> item));
        Map<String, Integer> selectedPerCrop = new HashMap<>();
        HashSet<Long> selectedBatches = new HashSet<>();
        List<Allocation> allocation = new ArrayList<>();
        long bonus = 0;

        for (DeliveryItem item : selection) {
            Requirement requirement = item == null ? null : byCode.get(item.code());
            if (requirement == null || item.quality() == null || item.quantity() == null
                    || item.quantity() <= 0 || item.quality() < requirement.minQuality() || item.quality() > 100) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid delivery selection");
            }
            int alreadySelected = selectedPerCrop.getOrDefault(requirement.code(), 0);
            if (item.quantity() > requirement.quantity() - alreadySelected) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Selected quantity exceeds requirement");
            }
            Stock batch = inventory.getOrDefault(requirement.cropId(), List.of()).stream()
                    .filter(candidate -> candidate.quality() == item.quality()).findFirst()
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT, "Selected stock no longer available"));
            if (!selectedBatches.add(batch.id())) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Duplicate delivery batch");
            }
            if (item.quantity() > batch.quantity()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Insufficient selected stock");
            }
            selectedPerCrop.put(requirement.code(), alreadySelected + item.quantity());
            allocation.add(new Allocation(batch.id(), item.quantity()));
            bonus += (long) item.quantity() * bonusPerUnit(batch.quality());
        }

        if (requirements.stream().anyMatch(item -> selectedPerCrop.getOrDefault(item.code(), 0) != item.quantity())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select the required amount of every crop");
        }
        return new Plan(allocation, bonus);
    }

    // 의뢰와 납품 가능한 재고, 보너스 정보를 주문서 화면에 보낼 응답으로 묶는다.
    private Board readBoard(long farmId, OffsetDateTime next, Payout payout) {
        Map<Long, List<Stock>> stock = readHarvests(farmId);
        List<OrderRow> rows = jdbc.sql("""
                SELECT o.id, o.accepted_at IS NOT NULL AS accepted, o.reward_gold,
                       COALESCE(t.title, '수확물 납품') AS title, COALESCE(t.description, '') AS description
                FROM player_orders o LEFT JOIN order_templates t ON t.id = o.template_id
                WHERE o.farm_id = :farm AND o.status = 'OPEN'
                ORDER BY accepted DESC, o.created_at, o.id
                """).param("farm", farmId).query(OrderRow.class).list();
        List<Order> orders = rows.stream().map(row -> {
            List<Requirement> items = readRequirements(row.id());
            List<OrderItem> displayItems = items.stream().map(item -> {
                List<Stock> batches = stock.getOrDefault(item.cropId(), List.of());
                long eligible = batches.stream().filter(batch -> batch.quality() >= item.minQuality())
                        .mapToLong(Stock::quantity).sum();
                List<DeliveryBatch> choices = row.accepted() ? batches.stream()
                        .map(batch -> new DeliveryBatch(batch.quality(), batch.quantity(),
                                bonusPerUnit(batch.quality()))).toList() : List.of();
                return new OrderItem(item.code(), item.name(), item.quantity(), item.minQuality(), eligible, choices);
            }).toList();
            Plan lowest = row.accepted() ? automaticPlan(items, stock, false) : null;
            Plan highest = lowest == null ? null : automaticPlan(items, stock, true);
            AutoReward autoReward = highest == null ? null : new AutoReward(lowest.bonusGold(), highest.bonusGold());
            return new Order(row.id(), row.title(), row.description(), row.accepted(), row.rewardGold(), displayItems, autoReward);
        }).toList();
        long gold = jdbc.sql("SELECT gold FROM farms WHERE id = :farm").param("farm", farmId).query(Long.class).single();
        Integer seconds = next == null ? null : (int) Math.max(0,
                (ChronoUnit.MILLIS.between(OffsetDateTime.now(ZoneOffset.UTC), next) + 999) / 1000);
        return new Board(orders, capacity(farmId), seconds, gold, payout);
    }

    private record BoardClock(boolean started, OffsetDateTime nextAt) {}
    private record OrderRow(long id, boolean accepted, long rewardGold, String title, String description) {}
    private record Requirement(long cropId, String code, String name, int quantity, int minQuality) {}
    private record Stock(long id, long cropId, int quantity, int quality) {}
    private record Allocation(long inventoryId, int quantity) {}
    private record Plan(List<Allocation> items, long bonusGold) {}

    public record DeliveryItem(String code, Integer quality, Integer quantity) {}
    public record DeliveryRequest(List<DeliveryItem> items, String mode) {}
    public record DeliveryBatch(int quality, int quantity, int bonusPerUnit) {}
    public record OrderItem(String code, String name, int quantity, int minQuality, long eligibleQuantity,
                            List<DeliveryBatch> batches) {}
    public record AutoReward(long lowestBonus, long highestBonus) {}
    public record Order(long id, String title, String description, boolean accepted, long rewardGold,
                        List<OrderItem> items, AutoReward autoReward) {}
    public record Payout(String title, long gold, long bonusGold) {}
    public record Board(List<Order> orders, int capacity, Integer secondsUntilNext, long gold, Payout payout) {}
}
