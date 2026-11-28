# PostgreSQL staging test plan

Run in a disposable staging project after the full migration is approved. Use separate connections for concurrency cases, test orders only, and roll back fixture transactions where possible. This is an acceptance plan and has not been run against PostgreSQL.

| Scenario | Procedure and expected result |
| --- | --- |
| Checkout vs checkout | Start two concurrent reserve calls for the last unit. One succeeds. The other returns out-of-stock. Repeat with simultaneous calls sharing an attempt key and verify only one Stripe session can be created. |
| Checkout vs admin | Hold advisory lock 987654321 in one transaction. Start an admin stock write in another session. Verify it waits and rechecks stock after the reservation commits. It must reject stock below the pending quantity. Two stock edits from the same starting quantity must reject the later stale change. |
| Variant edits | Try a casing or gray/grey duplicate. Try disabling a reserved variant. Both fail. Verify SKU edits and permitted deactivation leave the variant ID and historical order data intact. |
| Repeated paid and zero-total events | Replay each signed test event concurrently. Verify one order per session, one deduction, and an intact confirmation claim. Expiration delivered after either settled status must never release its reservation. Unpaid completion must never deduct stock. |
| Quantity mismatch and rollback | Test missing and additional variants, duplicate stable IDs and aliases, and under/over quantities against the real reservation lines. Force one item deduction to fail after another variant would have been updated and verify that all stock, status, and order-flag changes roll back. Repeat a valid event afterward. |
| Abandonment | Race Stripe-start authorization with the recovery claim. A row can reach only one path. Verify proven unstarted holds are released in one transaction and active and ambiguous holds are preserved. Replay the sweep after discarding its response. Simulate Stripe expiration before attachment and verify the signed webhook reconciles only the expired unpaid session. |
| Privileges and recovery | Verify human and anonymous roles cannot call privileged RPCs. Confirm the order trigger still rejects duplicate variants and email/gallery retry behavior is intact. Compare existing indexes and test query plans before adding new ones. |
