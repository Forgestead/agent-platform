package com.acme.shop.member;

import com.acme.shop.audit.AuditService;
import com.acme.shop.common.BusinessException;
import com.acme.shop.common.ErrorCode;
import com.acme.shop.common.SqlText;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MemberService {

    private final MemberMapper members;
    private final AuditService audit;
    private final Clock clock;

    public MemberService(MemberMapper members, AuditService audit, Clock clock) {
        this.members = members;
        this.audit = audit;
        this.clock = clock;
    }

    public Member get(Long id) {
        Member member = members.findById(id);
        if (member == null) {
            throw new BusinessException(ErrorCode.MEMBER_NOT_FOUND);
        }
        return member;
    }

    public List<Member> search(String keyword) {
        return members.search(SqlText.contains(keyword));
    }

    @Transactional
    public Member block(Long id) {
        if (get(id).status().equals("BLOCKED")) {
            throw new BusinessException(ErrorCode.MEMBER_ALREADY_BLOCKED);
        }
        members.updateStatus(id, "BLOCKED");
        audit.record("MEMBER_BLOCK", id);
        return get(id);
    }

    @Transactional
    public void withdraw(Long id) {
        if (members.delete(id, LocalDateTime.now(clock)) == 0) {
            throw new BusinessException(ErrorCode.MEMBER_NOT_FOUND);
        }
        audit.record("MEMBER_WITHDRAW", id);
    }
}
