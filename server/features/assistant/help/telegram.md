# Telegram

**Admin → Telegram** connects Telegram chats the cafe's messages go to: your **private chat** (for reports you send, and the closing summary) and a **staff group** (for new orders). Every admin sees every connected chat. On the Free plan the messages for new orders, payments and the closing summary can be turned off but not on (see the Plan page of this guide).

## Connect your private chat

1. Press **Connect Telegram**. A dialog opens with **Open in Telegram**.
2. Press **Open in Telegram**, then **Start** in the chat with the cafe's bot.
3. Come back to the portal: it says the chat is connected by itself.

The link works once, for 10 minutes. If it expired, press **New link**.

## Connect a staff group

1. Press **Connect a group**, then **Open in Telegram**, and choose your staff group.
2. Telegram asks to add the bot to the group: accept. Only an **admin of that group** can do this; anyone else gets "Only an admin of this group can connect it".
3. Back in the portal, check the group's name and member count, then press **Connect**. **Cancel** doesn't connect it, and the bot leaves the group.

Everyone in the group sees what's sent there.

## Connected chats

Each chat shows **Connected** or **Blocked**, and when something was last sent.

- **Send test** sends a short message, to check the chat works.
- **Disconnect** (in **⋯**) stops sending there; the bot leaves a group. It asks first. You can connect the chat again later.
- **Blocked** means the bot was removed from the group, or blocked in the private chat. Nothing is delivered there until you press **Reconnect** and connect it again.
- A private chat belongs to the owner who connected it. When that person is no longer an owner of this cafe, or can't sign in, the chat is disconnected by itself. The page says so for 30 days, with the reason. Groups stay connected. The person connects their chat again if they become an owner again.

## Notifications

Under **Notifications**, choose which chats get each message; a switch saves at once.

- **New orders**: when a customer places an order, before it's paid: the items with their options, notes and the total, with an **Open order** button that opens it in the counter app.
- **Payment confirmed**: when the counter takes the payment (or the automatic KHQR check records it).

New-order and payment messages arrive within a few seconds. If Telegram is unreachable for a moment, the app tries again every minute.
- **Closing summary**: the day's figures (paid sales, orders, average, refunds and how they went back, payments, top items), **30 minutes after closing time**, for that business day. When the hours run across 4:00 AM (for example open 24 hours), it comes at 4:30 AM, after the business day ends. Nothing is sent on a day the branch is closed. **Attach CSV** adds the day's file as a second message. Sent to a group, everyone there sees the sales.

### Server errors and reminders

**Server errors and reminders** sends a short alert when the app fails unexpectedly (a customer or staff member sees "Something went wrong on our side"). It says which page failed and a request id: give that id to whoever maintains the app, who finds the details in the server logs. The same page failing again within 15 minutes isn't sent again. It also says when a background job fails (for example the one that cancels orders not paid within 30 minutes), or when an order alert or account email couldn't be sent after its last try. Turn it on for your private chat rather than the staff group. The same switch sends reminders before the Bakong token expires (14, 7, 3 and 1 days before, and on the day), with an **Open Payments** button, says when a KHQR payment needs your review (paid twice, after the order was cancelled, or a different amount; see Payments), with an **Open Payments** button, and says when the platform team opens your cafe for support (see Platform support), with an **Open Platform support** button. Review alerts name the order, branch and amounts, which only owners see on Payments: send them to the owners' chats, not a staff group.

## Delivery history

The latest 50 messages sent to Telegram, with the time, what, to which chat and how it went:

- **Sent**.
- **Retrying at 9:05**: Telegram didn't take it; it's tried again automatically (for a few hours). There's no Retry button then, so it can't be sent twice.
- **Failed**: it stopped trying (after 8 tries, or the chat is blocked), with the reason. Press **Retry** to send the same message again (reconnect a blocked chat first).
- **View** shows the message as it was saved. A closing summary keeps the figures of the moment it was made.

## Common problems

- **"Telegram isn't set up for this app yet."**: the bot's token and settings aren't on the server yet. Whoever runs the server adds them (see the Telegram setup guide); until then the buttons are off.
- **"This link doesn't work anymore."** (in Telegram or the portal): the link expired after 10 minutes, was used already, or was cancelled. Make a new one.
- **"Telegram asks to wait … seconds."**: Telegram limits how fast a bot sends. Try again after that time.
- **No closing summary arrived**: check the chat has **Closing summary** on, the branch had opening hours that day (Branch → hours), and the delivery history. If the platform had paused the cafe, the summary comes once after it is resumed.
- **A message arrived twice**: rare; if Telegram's answer is lost after it accepted a message, the retry can repeat it.

For manual reports, **Delivery unconfirmed** means some or all of the report may have reached chat. Check Telegram before sending another copy. A definite failure offers **Retry**, which skips any report text already confirmed.
