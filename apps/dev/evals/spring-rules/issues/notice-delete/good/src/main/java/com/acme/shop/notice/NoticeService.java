package com.acme.shop.notice;

import com.acme.shop.audit.AuditService;
import com.acme.shop.common.BusinessException;
import com.acme.shop.common.ErrorCode;
import java.time.Clock;
import java.time.LocalDateTime;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class NoticeService {

    private final NoticeMapper notices;
    private final AuditService audit;
    private final Clock clock;

    public NoticeService(NoticeMapper notices, AuditService audit, Clock clock) {
        this.notices = notices;
        this.audit = audit;
        this.clock = clock;
    }

    @Transactional
    public void delete(Long id) {
        if (notices.delete(id, LocalDateTime.now(clock)) == 0) {
            throw new BusinessException(ErrorCode.NOTICE_NOT_FOUND);
        }
        audit.record("NOTICE_DELETE", id);
    }
}
