# Product deletion staging verification

The product deletion migration depends on the existing base inventory, variant deletion, and admin operations schema. It adds two service-role-only functions without changing existing RLS, table grants or records. Apply it before any approved application deployment. The existing application works with the added functions. An application rollback can leave the functions installed. A committed deletion cannot be undone through the dashboard.

Free port 4198 by stopping any existing staging dev server. From the repository root in an interactive VS Code PowerShell terminal, use the staging-only runner. Enter the staging PostgreSQL password at each of the three native masked prompts. The runner keeps those connections open and reuses them for all four races and cleanup.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-staging-variant-deletion.ps1 -ProductDeletion
```

The runner pins the isolated project `lzauuvbqnizmsajkqnyi`. It authenticates and checks three distinct backend PIDs in read-only transactions before any schema or fixture writes. It checks the stored staging configuration and prerequisites, applies [the migration](delete-store-product.sql) if absent, and runs [rollback-only fixtures](verify-store-product-deletion.sql). It verifies a row-lock wait behind publication and the shared inventory lock for stock adjustment, checkout reservations, and variant creation. It does not contact Stripe or write Storage objects. Stop on a missing cleanup PASS or partial migration.

The same command starts the loopback staging app using the saved private synthetic admin configuration and local mail sink. It submits direct signed-out and non-admin deletion requests, tests a wrong name and stocked-product blocker, then verifies successful deletion and redirect in Chromium at 390 px and 1440 px. It cleans up the generated Auth user, app fixture rows and inventory adjustment rows. Expect `PASS synthetic Auth user cleanup`, `PASS staging product deletion app fixture cleanup` and `PASS consolidated hosted staging product deletion verification`.

## Verification status

The first hosted batch failed before any database writes when PostgreSQL rejected the temporary password-file handoff. The native-prompt rerun completed. The owner reported `PASS consolidated hosted staging product deletion verification`, including permissions, historical and shared-image safeguards, inventory adjustment retention, rollback, all four observed real lock waits, unauthorized requests, exact name and stocked-product protection, desktop and mobile browser checks, and synthetic fixture cleanup. The release is still local and requires approval. See the [focused production release plan](product-deletion-release.md).
