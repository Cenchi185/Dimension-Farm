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

    @Bean BCryptPasswordEncoder passwords() { return new BCryptPasswordEncoder(11); }

    // One local server process. After a restart the browser uses its database-backed refresh cookie.
    @Bean SecretKey signingKey() {
        byte[] key = new byte[32];
        new SecureRandom().nextBytes(key);
        return new SecretKeySpec(key, "HmacSHA256");
    }

    @Bean JwtEncoder encoder(SecretKey key) { return new NimbusJwtEncoder(new ImmutableSecret<>(key)); }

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
