import { openDatabase } from "../../src/infrastructure/db/connection.mts";
import { checkoutService } from "../../src/infrastructure/db/checkout-service";
import { checkoutRequest } from "../../src/application/checkout";
import { CommerceError } from "../../src/domain/commerce";

// Separate native connection and OS process for each contender. The parent
// releases both after their connections are open and both quotes exist.
const [, , filename, cartId, body] = process.argv;
const input = checkoutRequest.parse(JSON.parse(body));
const db = openDatabase(filename);
process.once("message", () => {
  try {
    const invoice = checkoutService(db).checkout("sweets", cartId, input);
    process.send?.(invoice.invoiceNumber);
  } catch (error) {
    if (!(error instanceof CommerceError)) throw error;
    process.send?.(error.code);
  } finally {
    db.close();
    process.disconnect();
  }
});
process.send?.("ready");
