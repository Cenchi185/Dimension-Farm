package com.dimensionfarm;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.*;
import java.util.*;
import org.springframework.http.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private static final String COOKIE = "farm_refresh";
    private static final Duration LIFETIME = Duration.ofDays(7);
    private final SecureRandom random = new SecureRandom();
    private final JdbcClient jdbc;
    private final BCryptPasswordEncoder passwords;
    private final JwtEncoder encoder;
    private final String dummyHash;

    public AuthController(JdbcClient jdbc, BCryptPasswordEncoder passwords, JwtEncoder encoder) {
        this.jdbc = jdbc;
        this.passwords = passwords;
        this.encoder = encoder;
        dummyHash = passwords.encode(UUID.randomUUID().toString());
    }

    public record Credentials(String nickname, String password) {}
    public record Login(String nickname, String accessToken, UUID sessionId) {}
    private record Account(long id, String name, String hash) {}
    private record Session(UUID id, long userId, String name, Instant expires) {}

    private String validate(Credentials input) {
        String name = input.nickname() == null ? "" : input.nickname().strip();
        if (!name.matches("[가-힣A-Za-z0-9][가-힣A-Za-z0-9_]{1,19}") || input.password() == null
                || input.password().codePointCount(0, input.password().length()) < 8
                || input.password().isBlank() || input.password().getBytes(StandardCharsets.UTF_8).length > 72)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        return name;
    }

    // 계정과 초기 농장, 밭, 씨앗을 함께 생성해 가입 도중 실패해도 불완전한 농장이 남지 않게 한다.
    @PostMapping("/register")
    @Transactional
    public Login register(@RequestBody Credentials input, @CookieValue(name=COOKIE, required=false) String old,
                          HttpServletRequest request, HttpServletResponse response) {
        String name = validate(input);
        long uid = jdbc.sql("""
                INSERT INTO users(nickname,password_hash) VALUES (:name,:hash)
                ON CONFLICT DO NOTHING RETURNING id
                """).param("name", name).param("hash", passwords.encode(input.password()))
                .query(Long.class).optional().orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT));
        long farm = jdbc.sql("INSERT INTO farms(user_id,gold) VALUES (:uid,100) RETURNING id")
                .param("uid", uid).query(Long.class).single();
        jdbc.sql("""
                INSERT INTO farm_tiles(farm_id,x,y,soil_moisture)
                SELECT :farm,x,y,45 FROM generate_series(0,3) x CROSS JOIN generate_series(0,3) y
                """).param("farm",farm).update();
        jdbc.sql("""
                INSERT INTO inventory_items(farm_id,crop_type_id,item_kind,quantity)
                SELECT :farm,id,'SEED',CASE WHEN code='WHEAT' THEN 8 WHEN code IN ('TURNIP','CORN') THEN 3 ELSE 0 END
                FROM crop_types
                """).param("farm",farm).update();
        jdbc.sql("INSERT INTO farm_reservoirs(farm_id,capacity,water_amount) VALUES (:farm,300,90)")
                .param("farm",farm).update();
        jdbc.sql("""
                INSERT INTO farm_supplies(farm_id,code)
                SELECT :farm,code FROM (VALUES ('sprinkler'),('quality'),('speed')) items(code)
                """).param("farm",farm).update();
        return start(uid, name, old, request, response);
    }

    @PostMapping("/login")
    @Transactional
    public Login login(@RequestBody Credentials input, @CookieValue(name=COOKIE, required=false) String old,
                       HttpServletRequest request, HttpServletResponse response) {
        String name = validate(input);
        Account a = jdbc.sql("SELECT id,nickname,password_hash FROM users WHERE lower(nickname)=lower(:name)")
                .param("name",name).query((r,n) -> new Account(r.getLong(1),r.getString(2),r.getString(3)))
                .optional().orElse(null);
        if (!passwords.matches(input.password(), a == null ? dummyHash : a.hash()) || a == null)
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        return start(a.id(), a.name(), old, request, response);
    }

    private Login start(long uid, String name, String old, HttpServletRequest request, HttpServletResponse response) {
        revoke(old);
        String token = randomToken();
        Session s = new Session(UUID.randomUUID(), uid, name, Instant.now().plus(LIFETIME));
        jdbc.sql("""
                INSERT INTO login_sessions(id,user_id,refresh_hash,expires_at) VALUES (:id,:uid,:hash,:expires)
                """).param("id",s.id()).param("uid",uid).param("hash",digest(token))
                .param("expires",s.expires().atOffset(ZoneOffset.UTC)).update();
        return issue(s, token, request, response);
    }

    @PostMapping("/refresh")
    @Transactional
    public Login refresh(@CookieValue(name=COOKIE, required=false) String old,
                         @RequestHeader(name="X-Farm-Session",required=false) UUID expected,
                         HttpServletRequest request, HttpServletResponse response) {
        if (old == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        // 기존 해시 확인과 새 해시 저장을 한 UPDATE로 처리해 같은 갱신 토큰의 재사용을 막는다.
        String next = randomToken();
        Session s = jdbc.sql("""
                UPDATE login_sessions s SET refresh_hash=:next FROM users u
                WHERE s.user_id=u.id AND s.refresh_hash=:old AND s.expires_at > now()
                  AND (CAST(:expected AS uuid) IS NULL OR s.id=:expected)
                RETURNING s.id,u.id,u.nickname,s.expires_at
                """).param("next",digest(next)).param("old",digest(old)).param("expected",expected)
                .query((r,n) -> new Session(r.getObject(1,UUID.class),r.getLong(2),r.getString(3),
                        r.getObject(4,OffsetDateTime.class).toInstant()))
                .optional().orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
        return issue(s, next, request, response);
    }

    private Login issue(Session s, String refresh, HttpServletRequest request, HttpServletResponse response) {
        Instant now = Instant.now();
        var claims = JwtClaimsSet.builder().issuer(FarmSecurity.ISSUER).subject(Long.toString(s.userId()))
                .claim("sid",s.id().toString()).issuedAt(now).expiresAt(now.plusSeconds(900)).build();
        String jwt = encoder.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(),claims))
                .getTokenValue();
        cookie(refresh,Duration.between(now,s.expires()),request,response);
        return new Login(s.name(),jwt,s.id());
    }

    @PostMapping("/logout")
    @Transactional
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(@CookieValue(name=COOKIE, required=false) String token,
                       HttpServletRequest request, HttpServletResponse response) {
        revoke(token);
        cookie("", Duration.ZERO, request, response);
    }

    private void revoke(String token) {
        jdbc.sql("DELETE FROM login_sessions WHERE expires_at <= now() OR refresh_hash=:hash")
                .param("hash", token == null ? "" : digest(token)).update();
    }

    private void cookie(String value, Duration age, HttpServletRequest request, HttpServletResponse response) {
        response.addHeader(HttpHeaders.SET_COOKIE, ResponseCookie.from(COOKIE,value).httpOnly(true)
                .secure(request.isSecure()).sameSite("Strict").path("/api/auth").maxAge(age).build().toString());
    }

    private String randomToken() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String digest(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
