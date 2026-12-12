package com.dimensionfarm;

import com.nimbusds.jose.jwk.source.ImmutableSecret;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.UUID;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.core.*;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.security.web.SecurityFilterChain;

@Configuration
class FarmSecurity {
    static final String ISSUER = "dimension-farm";

    // 가입 때 비밀번호를 해시하고 로그인 때 입력값을 검증하는 데 쓴다.
    @Bean BCryptPasswordEncoder passwords() { return new BCryptPasswordEncoder(11); }

    // One local server process. After a restart the browser uses its database-backed refresh cookie.
    // 서버를 시작할 때 접근 토큰 서명과 검증에 사용할 임의 키를 생성한다.
    @Bean SecretKey signingKey() {
        byte[] key = new byte[32];
        new SecureRandom().nextBytes(key);
        return new SecretKeySpec(key, "HmacSHA256");
    }

    // 로그인 응답에 넣을 접근 토큰에 서버의 키로 서명한다.
    @Bean JwtEncoder encoder(SecretKey key) { return new NimbusJwtEncoder(new ImmutableSecret<>(key)); }

    // 요청의 접근 토큰을 받아 서명·만료 시각·로그인 기록을 검사하도록 설정한다.
    @Bean JwtDecoder decoder(SecretKey key, JdbcClient jdbc) {
        var decoder = NimbusJwtDecoder.withSecretKey(key).macAlgorithm(MacAlgorithm.HS256).build();
        // 서명과 만료 시간 외에도 세션 소유자를 확인한다. 로그아웃으로 삭제된 세션은 남은 토큰 수명과 관계없이 거부한다.
        OAuth2TokenValidator<Jwt> session = jwt -> {
            if (jwt.getExpiresAt() != null && jwt.hasClaim("sid") && jwt.getSubject() != null
                    && jdbc.sql("""
                        SELECT EXISTS (SELECT 1 FROM login_sessions
                        WHERE id = :sid AND user_id = :uid AND expires_at > now())
                        """).param("sid", UUID.fromString(jwt.getClaimAsString("sid")))
                    .param("uid", Long.parseLong(jwt.getSubject())).query(Boolean.class).single()) {
                return OAuth2TokenValidatorResult.success();
            }
            return OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token"));
        };
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(new JwtTimestampValidator(Duration.ZERO),
                new JwtIssuerValidator(ISSUER), session));
        return decoder;
    }

    // 요청이 Controller에 도착하기 전에 경로에 맞는 인증 규칙을 적용한다.
    @Bean SecurityFilterChain security(HttpSecurity http) throws Exception {
        // Cookie endpoints require a non-simple header. No cross-origin CORS access is granted.
        return http.sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(c -> c.ignoringRequestMatchers("/api/**"))
                .formLogin(f -> f.disable()).httpBasic(b -> b.disable()).logout(l -> l.disable())
                .authorizeHttpRequests(a -> a
                    .requestMatchers("/api/auth/**").access((auth, ctx) ->
                        new org.springframework.security.authorization.AuthorizationDecision(
                            "farm".equals(ctx.getRequest().getHeader("X-Farm-Request"))))
                    .requestMatchers("/api/**").authenticated()
                    .dispatcherTypeMatchers(jakarta.servlet.DispatcherType.ERROR).permitAll()
                    .anyRequest().denyAll())
                .oauth2ResourceServer(o -> o.jwt(org.springframework.security.config.Customizer.withDefaults()))
                .build();
    }
}
