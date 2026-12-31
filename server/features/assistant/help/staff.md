# Staff

**Admin → Staff** lists everyone with access to the admin portal or the counter app. Search by name or email; filter by role and branch. Click a name to change their access.

## Roles

| Role | What they can do |
|---|---|
| **Admin** | Everything: this admin portal (menu, staff, branch, payments), and the counter app at every branch, including cancelling paid orders. Only admins can sign in to the admin portal. |
| **Manager** (per branch) | Everything Staff do at their branches, plus **Manage** in the counter app: the branch's **Dining tables** and QR codes, and its **Reports** (view and print; no CSV or Telegram). They can't change opening hours, the menu or staff. |
| **Staff** (per branch) | The counter app at their branches: take payments, prepare and complete orders, cancel orders, mark items sold out. |

Admins work at every branch, so they need no branch. With two branches or more, a person can have **different roles per branch** (Manager at one, Staff at another).

Branches are the locations of your cafe: they share one menu, one staff list and the same customers; each has its own hours, tables, counter and orders.

A **Locked** badge means the cafe has more staff than its plan: that person can't use the counter until the plan is renewed or someone else is disabled (see the Plan page of this guide).

## Add a staff member

1. Press **Add staff member** (or **N**).
2. **Name** and **Email**.
3. Under **Access** choose **Admin**, **Manager** or **Staff**. For a Manager or Staff, tick their **Branches**. To give someone a different role at each branch, choose **Different per branch**, then press **Add branch** and pick the branch and role for each.
4. Press **Add**, then **Copy** the **Temporary password** that appears and give it to the person in person or through a private channel. It won't be shown again, so this step is part of adding them.
5. At their first sign-in they must choose their own password.

If the email already belongs to an account (someone who orders on the website, or works at another cafe), that account gets the access instead; they keep their own password and no temporary password is shown. They must have confirmed their email first: with the link the app emailed them, or with **Forgot password?** on the customer sign-in page (`/sign-in`). Someone whose account was made for this cafe can always be added again.

Staff sign in to the counter app at `/counter/sign-in`; admins sign in to this portal at `/admin/login`.

## Change someone's access

Click their name, change their **Access** or their branches, then **Save**. The change applies at once.

## Disable a staff member

From their row's menu choose **Disable**. They lose admin and branch access and are signed out everywhere. Their account keeps working as a customer account, and you can give them access again later with **Add staff member** and the same email.

## Reset a forgotten password

From their row's menu choose **Reset password**, then confirm. A **Temporary password** appears: **Copy** it and give it to the person in person or through a private channel. It won't be shown again. Their old password stops working at once and they are signed out everywhere (the admin portal and the counter app). At their next sign-in they must choose a new password.

**Reset password** is only for people whose account was made for this cafe. They can work here without confirming their email, but another cafe can add them only once they have. After **Reset password** they confirm it again. Someone who already had an account resets it themselves: **Forgot password?** on the customer sign-in page (`/sign-in`) emails them a link.

You can't reset your own password here: use **Change password** in your account menu.

## No answer after Add

If the connection drops while adding someone, the app checks whether they were saved. If they were, it says so and they are in the list. A new account's temporary password can't be shown then: press **Reset password** for a new one. If there is still no answer, press **Add** again; nobody is added twice.

If the connection drops after **Reset password**, the app says the password may have been changed and refreshes the list. Press **Reset password** again for a new one.

## Two-step sign-in

The **Two-step** column shows who signs in with a code from an authenticator app as well as their password (**On**) and who doesn't (**Off**); on a phone, a shield with "Two-step sign-in" under the person's access. Each person turns it on or off for themselves, from **Account security** in their user menu (in this portal or in the counter app). You can't turn it on or off for someone else here.

The **Last active here** column shows when each person last opened this cafe's admin portal or counter app ("2 hours ago"; to the hour), or **Not yet**. Hover it for the exact date and time. It never shows what they do at another cafe. Someone you thought had left but who was active recently: **Disable** them, which signs them out everywhere.

## Saving access

Changing how you enter the same roles leaves Save disabled. When you change someone's access, they sign in again on their next request. If you see **Reload saved access**, use it to see the current roles alongside your choices. Check every branch before saving because Save replaces all roles. If a reply goes missing, check the refreshed staff list before trying again.

## Common problems

- **"Confirm it's you"** when you make someone an **Admin**: enter your own password, then **Confirm**. It's asked at most once every 15 minutes on this device, so someone using your unlocked phone can't hand out admin access. **Cancel** changes nothing.

- **"The cafe needs at least one admin. Make someone else an admin first."**: you can't remove or disable the last admin.
- **"You can't remove your own admin role."**: another admin must do it.
- **"Pick at least one branch"**: a Manager or Staff needs a branch; tick one, or choose **Admin**.
- **"This person already has staff access. Edit them instead."**: find them in the list and change their access.
- **"This person already has an account, but hasn't confirmed its email. They must confirm their email first: “Forgot password?” on the customer sign-in page does it."**: ask them to use **Forgot password?** on the customer sign-in page (`/sign-in`), which confirms the email, then add them again. The link in the confirmation email works too, opened where they are signed in.
- **A staff member forgot their password**: use **Reset password** from their row's menu (above). If it's off ("They reset it themselves"), they use **Forgot password?** on the customer sign-in page.
- **"You can't reset your own password here."**: use **Change password** in your account menu.
