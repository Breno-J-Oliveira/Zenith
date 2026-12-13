UPDATE "Task"
SET
  "status" = CASE
    WHEN "status" = 'CANCELLED' THEN 'CANCELLED'
    WHEN "status" = 'COMPLETED' OR "completed" = 1 THEN 'COMPLETED'
    ELSE 'ACTIVE'
  END,
  "completed" = CASE
    WHEN "status" = 'CANCELLED' THEN 0
    WHEN "status" = 'COMPLETED' OR "completed" = 1 THEN 1
    ELSE 0
  END
WHERE "status" NOT IN ('ACTIVE', 'COMPLETED', 'CANCELLED')
  OR "completed" <> ("status" = 'COMPLETED');
