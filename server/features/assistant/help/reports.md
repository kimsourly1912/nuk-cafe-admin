# Reports

**Reports** in the sidebar shows how the cafe is doing: **Summary**, **Sales by item** and **Order history**. Admins only. Reports also let you send to Telegram or record an order refund.

## Choosing the period

On the Free plan, Summary and Sales by item show today, and Order history goes back 30 days. Other days are faded, like **Download CSV** and **Send to Telegram** (see the Plan page of this guide).

The date button at the top left of every report chooses the period: **Today**, **Yesterday**, **Last 7 days**, **This month**, or two days on the calendar (the first and last day; at most 93 days). On a computer the calendar shows last month and this month, and the second day you click applies the period. On a phone the date button opens a sheet: tap a period, or **Custom range**, tap the first and last day, then **Apply**. The line under it says which branch, its time zone, and when the numbers were read ("Updated 2:35 PM").

A **business day runs from 4:00 AM to 4:00 AM** in the branch's time zone (Asia/Phnom_Penh for Riverside). A payment at 12:30 AM counts on the day before. Moving from one report to another keeps the period.

## Summary

- **Paid sales**: payments taken in the period, whenever the order was placed; with the change against the period before. While the period includes today (**Today**, **Last 7 days**, **This month**), the period before counts only **up to the same time**; finished periods compare in full.
- **Paid orders**, **Average order** (paid sales ÷ paid orders), **Refunds** (money returned in the period: paid orders cancelled at the counter, and refunds recorded here), and **Net sales** = paid sales − refunds. **Free drinks** (stamp card) shows how many and what they were worth; they aren't in paid sales.
- **Paid sales by hour** for one day, **by day** for longer periods. Point at or tap a bar (or Tab to the chart and use the arrow keys) to see its sales and number of orders.
- **Payments**: Cash USD, Cash riel (the riel taken, each at the rate used that day, and its dollar value), KHQR, and the total. **Refunds given back** below it shows how refunds went back, by cash or by KHQR, on the day the money was returned. It can differ from how the order was paid.
- **Current orders** (only when the period includes today; live): waiting for payment, preparing, ready. Otherwise **Orders placed in this period**.
- **Best sellers**: the top 5 items by quantity sold.
- **Cancelled, not paid**: by the customer, by the cafe, and expired unpaid (not paid within 30 minutes).

## Sales by item

Each item's **Quantity sold**, **Paid sales** (with its add-ons) and **Refunded**, for orders paid (or refunded) in the period. Search with **Find an item**, filter by category, and press a column's name to sort by it. The last row shows the totals of every matching item.

## Order history

Every order placed in the period. Search by **order number** (numbers restart every business day) and filter by **Type**, **Payment** (Unpaid, Paid, Refunded, Not paid) and **Progress** (Waiting for payment, Preparing, Ready, Completed, Cancelled) and **Method**. On a phone, the filters are under **Filters**: choose, then press **Apply filters**.

Press an order's number to open it: its items with options, add-ons and notes, the payment (method, amount, reference, who took it and when, and any money returned), and a timeline of every step with its day and time and who did it.

**Refund order** (cafe owners): open it on a **ready or completed** order paid in the last **30 days** to check the amount. Give the money back yourself by cash or KHQR/bank transfer, choose **Cash** or **KHQR**, enter **why**, and press **Refund** to record the return. Always the full amount. The dialog shows the recorded currency and amount for an issued KHQR. If it says **Refund window closed**, the 30 days have passed. If it says **Couldn’t confirm the refund**, press **Check refund** to recover the original request before returning any more money. A ready order is cancelled and leaves the counter. A completed order stays completed and its payment shows **Refunded**. The refund counts in Reports on the day you record it. An order still being prepared is cancelled at the counter instead, saying how the money went back.

## Download CSV and Print

- **Download CSV** saves a spreadsheet file with every matching row (not only the page shown), with the page's filters and order. It opens in Excel or Google Sheets.
- **Print** prints the report in black and white on A4, with the branch, the period, when it was printed and by whom, and how the numbers are counted. Sales by item and Order history print the page shown, and say which rows ("Printed: items 1–20 of 45"). For every row, use **Download CSV**.

- **Send to Telegram** (Summary and Sales by item, once Telegram is set up). Choose a connected chat and tick **Attach CSV** if you want the file. Review the **Preview** before pressing **Send**. If the figures change, review the updated preview and press **Send** again. If the chat is no longer available, choose another chat. Choosing a group warns that everyone in it will see the figures. If a preview fails to load, press **Retry** under **Preview** before sending.
- After a delivery starts, **Try again** sends only the part Telegram refused. **Check delivery** checks the same attempt if it is still going or the reply was lost. Closing or reloading in the same tab keeps the attempt. When delivery is unconfirmed, check the Telegram chat. After a confirmed send, **Send another copy** asks before starting a separate delivery. Admin → Telegram → Delivery history shows the result.

On a phone these are in the **⋯** (Actions) menu.

## Common problems

- **A payment isn't in today's sales**: sales count when the payment is taken, not when the order was placed. An order placed yesterday and paid today counts today.
- **"More than 20,000 orders match"** (CSV): choose a shorter period or add filters.
- **Numbers changed after printing**: today's numbers keep changing until the business day ends at 4:00 AM. Past days don't change, except for refunds, which count on the day the money was returned.
- **No Refund order button**: only cafe owners see it, and only for a ready or completed order paid in the last 30 days that isn't refunded yet. A manager's reports on the counter don't have it.
