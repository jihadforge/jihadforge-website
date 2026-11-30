# JihadForge admin guide

These tools are implemented locally. Hosted verification of the consolidated update and an approved release are required before they appear on the live dashboard.

## Inventory

Open **Inventory**. **On hand** is physical stock, **Held** is pending checkout stock, and **Available** is what remains after holds. An expired hold can remain counted until Stripe or recovery confirms it can be released. Out-of-stock variants are separate from low stock, which defaults to 1–5 available units. The release environment can set `LOW_STOCK_THRESHOLD` to a whole number between 0 and 999. Zero disables the low-stock band while keeping out-of-stock labels.

Enter new quantities, supply a reason, and confirm **Save inventory**. If a quantity changed or a reservation prevents the update, the entire batch is rejected. Refresh and reconcile your count before retrying. The recent history records each committed adjustment and its authorized actor. Order deductions are recorded separately. Reservation releases do not change physical stock.

## Orders

- Search by full order number, tracking number, customer name, or email. Combine search with fulfillment and date filters, then apply them before downloading an export.
- Open an order to copy a shipping field or the entire address. **Packing slip** opens a price-free printable page. Use the browser’s Print or Save as PDF option.
- Add internal notes for fulfillment context. Notes are private and append-only. Avoid entering payment details.
- The standard CSV contains recorded financial amounts in minor currency units, such as cents, with the currency identified. It excludes historical test and unclassified sessions and contains no customer contact or shipping fields. It is an operations export. Refunds, fees, and expenses are outside its scope.
- Merchant notification is optional. Set `MERCHANT_ORDER_EMAIL` as a server-only Production environment variable through the approved release. Without a valid recipient, new orders still process normally and no merchant notification is queued. It applies to newly processed, verified live store orders. Both existing recovery jobs can retry within the notification deadline. After that deadline, check provider evidence before taking manual action. No schedule change is required.

## Products

- **Duplicate as draft** copies images and variant structure. It creates a new slug, clears SKUs, and starts each variant at zero stock. Source and copy can share image files. Removing an image reference preserves the asset while another listing references it.
- Use **Move earlier** and **Move later** within the gallery. Featured and color-main designations retain their priority. Edit **Alt text** for each image. A product-based description is used where alt text is blank.
- Open **Create a variant matrix** and enter comma-separated sizes and colors. Review the combinations and generated SKUs, then confirm. Any duplicate or conflicting SKU rejects the complete batch.
- Use **Preview draft** to check the public presentation while signed in. Preview purchasing is disabled. Product images still use the existing public Storage bucket, so avoid uploading embargoed assets that require private storage.
- Deactivate variants with stock or linked history. Permanent deletion requires zero stock and no historical order or reservation references. A pending reservation may temporarily prevent deactivation.

### Permanent product deletion

This feature is implemented locally and awaits a separate release. Open a product’s edit page and scroll to **Danger Zone**. Only a draft or archived product with zero physical stock and no order or reservation history can be deleted. If blocked, read the reason and use **Archive in product settings** when you want to hide the product while keeping its record.

For an eligible product, choose **Delete Product**, type its exact name, and confirm. This removes its catalog record, variant records, and gallery links together. Other listings’ images, files in Storage, and inventory adjustment history are preserved. The Products list shows a confirmation after deletion. Choose archival whenever you might need the product again.

## Reports

Dashboard and Analytics use America/New_York calendar dates. Today and rolling periods include the selected day, and custom start and end dates are inclusive. The dashboard’s inventory and shipment cards show the current operational backlog independent of the sales period.

Sales and exports include settled orders with a live Stripe Checkout Session ID and recorded inventory deduction. This includes genuine zero-total promotional orders. Unknown legacy session types remain visible in Orders but are excluded from reports until the owner can verify them. Review ambiguous records against Stripe’s live dashboard. Do not infer classification from a customer name, price, or zero total.

Merchandise, discounts, shipping, sales tax and customer payments are separate. Legacy discounts are inferred when the recorded amounts reconcile. Inconsistent or missing fields are marked incomplete. Reports do not reconcile refunds, fees, costs or profit.
