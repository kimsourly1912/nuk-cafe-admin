-- Scrub saved order alerts for accounts erased before this release. The generated name follows
-- the escaped order type and saved table label. Keep the payment suffix, notes and button intact.
WITH alert_messages AS (
  SELECT d.id, d.tenant_id, d.kind, json_extract(d.message, '$.html') AS html,
    CASE WHEN o.order_type = 'dine_in' THEN
      'Dine-in' || coalesce(' · ' || replace(replace(replace(nullif(o.table_label, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '') || ' · '
    ELSE 'Pickup · ' END AS prefix
  FROM user AS u
  JOIN orders AS o ON o.customer_id = u.id
  JOIN telegram_destinations AS destination ON destination.tenant_id = o.tenant_id
  JOIN notification_deliveries AS d ON d.destination_id = destination.id
    AND d.tenant_id = o.tenant_id
    AND d.dedupe_key IN ('new_order:' || o.id, 'payment:' || o.id)
    AND d.dedupe_key = d.kind || ':' || o.id
  WHERE u.anonymized_at IS NOT NULL
), headings AS (
  SELECT *, instr(html, '</b>' || char(10)) AS heading_end
  FROM alert_messages
), names AS (
  SELECT *, heading_end + length('</b>' || char(10)) + length(prefix) AS name_start
  FROM headings
  WHERE heading_end > 0
    AND substr(html, heading_end + length('</b>' || char(10)), length(prefix)) = prefix
), suffixes AS (
  SELECT *, instr(substr(html, name_start), CASE WHEN kind = 'payment' THEN ' · ' ELSE char(10) END) AS name_end
  FROM names
)
UPDATE notification_deliveries AS d
SET message = json_set(d.message, '$.html', substr(s.html, 1, s.name_start - 1) || 'Deleted account' || substr(s.html, s.name_start + s.name_end - 1))
FROM suffixes AS s
WHERE d.id = s.id AND d.tenant_id = s.tenant_id AND s.name_end > 0;
