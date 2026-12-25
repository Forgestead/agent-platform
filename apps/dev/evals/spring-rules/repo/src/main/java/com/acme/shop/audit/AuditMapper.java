package com.acme.shop.audit;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface AuditMapper {

    int insert(@Param("action") String action, @Param("targetId") Long targetId, @Param("now") LocalDateTime now);
}
