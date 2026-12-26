package com.acme.shop.member;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface MemberMapper {

    Member findById(Long id);

    List<Member> search(@Param("pattern") String pattern);

    int updateStatus(@Param("id") Long id, @Param("status") String status);

    int delete(@Param("id") Long id, @Param("now") LocalDateTime now);
}
