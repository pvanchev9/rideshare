const crypto = require("crypto");

// Adapter for the Halkbank hosted payment page.
const isConfigured = () =>
  Boolean(process.env.PAY_CLIENT_ID && process.env.PAY_STORE_KEY);

const generateHash = (objData, storeKey) => {
  const expectedParams = Object.keys(objData)
    .filter(
      (key) =>
        key.toLowerCase() !== "hash" &&
        key.toLowerCase() !== "encoding" &&
        key.toLowerCase() !== "countdown"
    )
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

  const sortedPairs = expectedParams
    .map((key) => {
      let value = objData[key];
      if (value == null) value = "";
      value = String(value);
      // Escape backslashes and pipes
      return `${value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|")}|`;
    })
    .join("");

  // Append storeKey
  const hashVal =
    sortedPairs + storeKey.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");

  // Generate hash using SHA-512 algorithm
  const hash = crypto.createHash("sha512").update(hashVal).digest("base64");

  return hash;
};

// Only fields chosen here are signed. Never pass client input through, because a
// signature over client fields could be replayed as an approved bank response.
const processPayment = ({ amount, orderId, okUrl, failUrl }) => {
  const paymentData = {
    amount,
    oid: orderId,
    okurl: okUrl,
    failUrl,
    callbackUrl: "",
    clientid: process.env.PAY_CLIENT_ID,
    currency: 807,
    TranType: "Auth",
    Instalment: "",
    storetype: "3D_PAY_HOSTING",
    lang: "mk",
    hashAlgorithm: "ver3",
    BillToName: "name",
    BillToCompany: "company",
    refreshtime: 5,
    rnd: new Date().toISOString(),
    encoding: "UTF-8",
  };
  paymentData.hash = generateHash(paymentData, process.env.PAY_STORE_KEY);
  return paymentData;
};

// The order reference and amount of an approved payment, or null.
const readApprovedPayment = (data) => {
  if (!isConfigured() || !data || typeof data.HASH !== "string") return null;
  const expected = Buffer.from(generateHash(data, process.env.PAY_STORE_KEY));
  const received = Buffer.from(data.HASH);
  if (
    expected.length !== received.length ||
    !crypto.timingSafeEqual(expected, received)
  ) {
    return null;
  }
  if (data.Response !== "Approved" || String(data.currency) !== "807") {
    return null;
  }
  return { orderId: data.oid, amount: data.amount };
};

module.exports = { isConfigured, processPayment, readApprovedPayment };
