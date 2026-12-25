package com.acme.shop.audit;

import java.time.Clock;
import java.time.LocalDateTime;
import org.springframework.stereotype.Service;

/** 관리자가 바꾼 것을 남긴다. */
@Service
public class AuditService {

    private final AuditMapper audits;
    private final Clock clock;

    public AuditService(AuditMapper audits, Clock clock) {
        this.audits = audits;
        this.clock = clock;
    }

    public void record(String action, Long targetId) {
        audits.insert(action, targetId, LocalDateTime.now(clock));
    }
}
