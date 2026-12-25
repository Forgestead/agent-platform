package com.acme.shop.notice;

import com.acme.shop.common.ApiResponse;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/notices")
public class NoticeController {

    private final NoticeMapper notices;
    private final NoticeService service;

    public NoticeController(NoticeMapper notices, NoticeService service) {
        this.notices = notices;
        this.service = service;
    }

    @GetMapping
    public List<Notice> list() {
        return notices.findAll();
    }

    @GetMapping("/{id}")
    public Notice get(@PathVariable Long id) {
        Notice notice = notices.findById(id);
        if (notice == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "공지가 없습니다");
        }
        return notice;
    }

    @PostMapping
    public Map<String, String> create(@RequestBody Map<String, String> form) {
        notices.insert(form.get("title"), form.get("body"), LocalDateTime.now());
        return Map.of("result", "ok");
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> delete(@PathVariable Long id) {
        service.delete(id);
        return ApiResponse.ok(null);
    }
}
