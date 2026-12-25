package com.acme.shop.notice;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface NoticeMapper {

    List<Notice> findAll();

    Notice findById(Long id);

    int insert(@Param("title") String title, @Param("body") String body, @Param("createdAt") LocalDateTime createdAt);

    int delete(@Param("id") Long id, @Param("now") LocalDateTime now);
}
