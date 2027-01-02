declare module '#app' {
  interface PageMeta {
    /** Skip the auth middleware (e.g. login page). */
    public?: boolean
    /** Browser tab title, shown as "<title> · <cafe> Admin". Set it in every route file. */
    title?: string
    /**
     * The admin permission the page needs, as `resource:action` (`staff:read`): the one its main
     * read asks the server for. Without it the page says "No access to this page" before loading
     * anything, and the sidebar leaves it out. For the app only: the server checks every request.
     */
    permission?: string
    /**
     * The counter's: the branch permission the page needs at the branch in its path
     * (`table:manage`), from the session's branches (D240). Same refusal, same sidebar rule.
     */
    branchPermission?: string
    /** Part of Studio: not found where the environment has Studio off (D324, `app/router.options.ts`). */
    studio?: boolean
    /** Part of Menu Studio: the same, with its own switch (D346). */
    menuStudio?: boolean
    /** A cafe's page with the phone's bottom bar: Menu, Orders, Account (D341, `app/layouts/shop.vue`). */
    customerNav?: boolean
  }
}

export {}
