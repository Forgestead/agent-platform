package com.acme.shop.member;

import com.acme.shop.common.ApiResponse;
import java.util.List;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/members")
public class MemberController {

    private final MemberService members;

    public MemberController(MemberService members) {
        this.members = members;
    }

    @GetMapping
    public ApiResponse<List<Member>> search(@RequestParam(defaultValue = "") String keyword) {
        return ApiResponse.ok(members.search(keyword));
    }

    @GetMapping("/{id}")
    public ApiResponse<Member> get(@PathVariable Long id) {
        return ApiResponse.ok(members.get(id));
    }

    @PostMapping("/{id}/block")
    public ApiResponse<Member> block(@PathVariable Long id) {
        return ApiResponse.ok(members.block(id));
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> withdraw(@PathVariable Long id) {
        members.withdraw(id);
        return ApiResponse.ok(null);
    }
}
