package com.acme.shop.common;

public final class SqlText {

    private SqlText() {
    }

    /** `LIKE ... ESCAPE '!'` 에 넣을 「포함」 검색어. */
    public static String contains(String keyword) {
        return "%" + keyword.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
    }
}
