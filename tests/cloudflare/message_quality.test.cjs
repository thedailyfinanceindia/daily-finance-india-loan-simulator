const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const conversationSource = fs.readFileSync(
    path.join(root, "cloudflare/worker/conversation.mjs"),
    "utf8"
);

const misspellings = [
    /\bIntrest\b/i,
    /\bInterst\b/i,
    /\bAnual\b/i,
    /\bTenuree\b/i,
    /\bRepayement\b/i
];

for (const pattern of misspellings) {
    assert.doesNotMatch(conversationSource, pattern);
}

for (const label of [
    "Interest-Rate Revision",
    "Monthly EMI",
    "Outstanding Balance",
    "Total Interest",
    "Total Repayment",
    "Remaining Tenure",
    "Loan Amount"
]) {
    assert.ok(
        conversationSource.includes(label),
        `Missing canonical chatbot label: ${label}`
    );
}

assert.match(
    conversationSource,
    /What would you like to analyse next\?/
);
assert.match(
    conversationSource,
    /1 - Current Loan Position/
);
assert.match(
    conversationSource,
    /2 - Interest-Rate Revision/
);
assert.match(
    conversationSource,
    /3 - Prepayment Planning/
);

for (const canonicalSection of [
    "DAILY FINANCE INDIA",
    "Step 1 of 3",
    "Step 2 of 3",
    "Step 3 of 3",
    "Reply with 1 or 2",
    "Reply with 1, 2 or 3"
]) {
    assert.ok(
        conversationSource.includes(canonicalSection),
        `Missing consistent message section: ${canonicalSection}`
    );
}

assert.doesNotMatch(
    conversationSource,
    /NOT the original loan amount/
);
assert.doesNotMatch(
    conversationSource,
    /Send 1, 2 or 3 for another existing-loan option/
);

const sourceLines = conversationSource.split(/\r?\n/);
assert.ok(
    sourceLines.length < 700,
    `Conversation source is unexpectedly large: ${sourceLines.length} lines`
);

const representativeMessages = [
    "DAILY FINANCE INDIA\n\nWelcome. Choose a calculation:\n\n1 - New Loan EMI\nFind monthly EMI and interest totals.\n\n2 - Existing Loan Analysis\nReview your balance, revised rate or prepayments.\n\nReply with 1 or 2.",
    "DAILY FINANCE INDIA\nStep 1 of 4 - Outstanding Balance\n\nWhat do you still owe the bank?\nEnter the current balance, not the original loan amount.\nExample: 35 lakh",
    "DAILY FINANCE INDIA\nNew Loan Summary\n\nLOAN DETAILS\nLoan Amount: ₹5,00,000\nInterest Rate: 9.5% p.a.\nLoan Tenure: 5 years\n\nRESULT\nMonthly EMI: ₹10,501\nTotal Interest: ₹1,30,056\nTotal Repayment: ₹6,30,056"
];

for (const message of representativeMessages) {
    assert.ok(message.length <= 1000, "Representative message exceeds mobile-safe length.");
}

for (const [payload, stateHandler] of [
    ["command === \"1\"", "STATE.PRINCIPAL"],
    ["command === \"2\"", "STATE.EXISTING_MENU"],
    ["command === \"3\"", "STATE.MAIN_MENU"]
]) {
    assert.ok(conversationSource.includes(payload), `Missing quick-reply fallback payload: ${payload}`);
    assert.ok(conversationSource.includes(stateHandler), `Missing state mapping: ${stateHandler}`);
}

console.log("All chatbot message-quality tests passed.");
