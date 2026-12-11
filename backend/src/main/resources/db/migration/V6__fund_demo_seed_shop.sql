UPDATE farms f
SET gold = f.gold + 100
FROM users u
WHERE u.id = f.user_id AND u.nickname = '__local_demo_farm__';
