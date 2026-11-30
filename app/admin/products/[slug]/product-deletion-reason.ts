export function productDeletionReason(code: string) {
  switch (code) {
    case "status": return "Only draft or archived products can be deleted. Archive this product first.";
    case "stock": return "A variant still has physical inventory. Archive the product if you want to hide it while retaining stock records.";
    case "reservation": return "This product has inventory reservation history. Keep its record and use archival.";
    case "order": return "This product appears in order history. Keep its record and use archival.";
    case "confirmation": return "The name does not match the product’s current name. Refresh and try again.";
    case "missing": return "This product no longer exists. Return to Products to refresh the catalog.";
    default: return "Deletion eligibility is unavailable. Refresh the page before retrying.";
  }
}
