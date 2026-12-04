const assert = require("node:assert/strict");
const { MemoryD1 } = require("./memory_d1.cjs");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const { webcrypto } = require("node:crypto");

if (!globalThis.crypto) {
    globalThis.crypto = webcrypto;
}

async function signedRequest(senderId, messageId, text, secret, timestamp) {
    const body = JSON.stringify({
        object: "instagram",
        entry: [{
            messaging: [{
                sender: { id: senderId },
                timestamp,
                message: { mid: messageId, text }
            }]
        }]
    });

    const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
    );
    const signature = await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(body)
    );

    return new Request("https://worker.test/webhook", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-Hub-Signature-256": `sha256=${Buffer.from(signature).toString("hex")}`
        },
        body
    });
}

async function verifyConcurrentDeliveryAndOrdering(context) {
    const {
        worker, senderIds, secret, baseTimestamp, env, sentMessages
    } = context;
    const startResponses = await Promise.all(senderIds.map((senderId, index) =>
        signedRequest(
            senderId,
            `start-${index}`,
            "HI",
            secret,
            baseTimestamp + index
        ).then(request => worker.fetch(request, env))
    ));

    assert.ok(startResponses.every(response => response.status === 200));
    assert.equal(sentMessages.length, senderIds.length);
    assert.equal(env.DB.conversations.size, senderIds.length);

    for (const senderId of senderIds) {
        assert.equal(
            env.DB.conversations.get(senderId).state,
            "WAITING_FOR_MAIN_MENU"
        );
        assert.ok(
            sentMessages.some(message => message.recipient.id === senderId),
            `Expected a reply for ${senderId}.`
        );
    }
    assert.match(
        env.DB.outbound.get("start-0").message_text,
        /DAILY FINANCE INDIA/
    );
    assert.match(
        env.DB.outbound.get("start-0").message_text,
        /Reply with 1 or 2/
    );

    for (const [index, senderId] of senderIds.entries()) {
        await worker.fetch(
            await signedRequest(
                senderId,
                `start-new-loan-${index}`,
                "1",
                secret,
                baseTimestamp + 50 + index
            ),
            env
        );
        assert.equal(
            env.DB.conversations.get(senderId).state,
            "WAITING_FOR_PRINCIPAL"
        );
    }

    const sentBeforeRetry = sentMessages.length;
    const duplicateRequests = await Promise.all([0, 1].map(() =>
        signedRequest(
            senderIds[0],
            "duplicate-event",
            "500000",
            secret,
            baseTimestamp + 100
        )
    ));
    const duplicateResponses = await Promise.all(
        duplicateRequests.map(request => worker.fetch(request, env))
    );

    assert.ok(duplicateResponses.every(response => response.status === 200));
    assert.equal(
        sentMessages.length,
        sentBeforeRetry + 1,
        "A duplicate inbound event should create one outbound reply."
    );
    assert.equal(
        env.DB.conversations.get(senderIds[0]).state,
        "WAITING_FOR_RATE"
    );

    const sequentialRequests = await Promise.all([
        signedRequest(
            senderIds[1],
            "same-sender-principal",
            "500000",
            secret,
            baseTimestamp + 200
        ),
        signedRequest(
            senderIds[1],
            "same-sender-rate",
            "8.5",
            secret,
            baseTimestamp + 201
        )
    ]);
    const sequentialResponses = await Promise.all(
        sequentialRequests.map(request => worker.fetch(request, env))
    );

    assert.ok(sequentialResponses.every(response => response.status === 200));
    assert.equal(
        env.DB.conversations.get(senderIds[1]).state,
        "WAITING_FOR_TENURE",
        "Same-sender messages should be applied in provider timestamp order."
    );
    assert.equal(
        env.DB.conversations.get(senderIds[1]).principal,
        500000
    );
    assert.equal(
        env.DB.conversations.get(senderIds[1]).annual_rate,
        8.5
    );

    const staleMessageResponse = await worker.fetch(
        await signedRequest(
            senderIds[1],
            "late-old-event",
            "900000",
            secret,
            baseTimestamp + 199
        ),
        env
    );
    assert.equal(staleMessageResponse.status, 200);
    assert.equal(
        env.DB.conversations.get(senderIds[1]).state,
        "WAITING_FOR_TENURE",
        "A late older event must not overwrite newer conversation state."
    );
    assert.equal(
        env.DB.outbound.get("late-old-event").message_text.includes(
            "received that message out of order"
        ),
        true
    );

    const resetRequests = await Promise.all([
        signedRequest(
            senderIds[2],
            "reset-a",
            "RESET",
            secret,
            baseTimestamp + 300
        ),
        signedRequest(
            senderIds[2],
            "reset-b",
            "RESET",
            secret,
            baseTimestamp + 301
        )
    ]);
    const resetResponses = await Promise.all(
        resetRequests.map(request => worker.fetch(request, env))
    );

    assert.ok(resetResponses.every(response => response.status === 200));
    assert.equal(
        env.DB.conversations.get(senderIds[2]).state,
        "WAITING_FOR_MAIN_MENU"
    );

    for (const [index, greeting] of ["HELLO", "HI", "MENU"].entries()) {
        await worker.fetch(
            await signedRequest(
                senderIds[2],
                `main-menu-${index}`,
                greeting,
                secret,
                baseTimestamp + 310 + index
            ),
            env
        );
        assert.equal(
            env.DB.conversations.get(senderIds[2]).state,
            "WAITING_FOR_MAIN_MENU"
        );
    }
}

async function verifyExistingLoanFlows(context) {
    const { worker, secret, baseTimestamp, env } = context;
    const senderId = "test-sender-10";
    const existingFollowUp = /WHAT NEXT\?\nWhat would you like to analyse next\?\n\n1 - Current Loan Position\n2 - Interest-Rate Revision\n3 - Prepayment Planning\n\nReply with 1, 2 or 3\./;

    await worker.fetch(
        await signedRequest(
            senderId,
            "existing-reset",
            "RESET",
            secret,
            baseTimestamp + 799
        ),
        env
    );
    const menuResponse = await worker.fetch(
        await signedRequest(senderId, "existing-menu", "2", secret, baseTimestamp + 800),
        env
    );
    assert.equal(menuResponse.status, 200);
    assert.equal(
        env.DB.conversations.get(senderId).state,
        "WAITING_FOR_EXISTING_MENU"
    );

    for (const [messageId, text] of [
        ["position-1", "1"],
        ["position-2", "1000000"],
        ["position-3", "10"],
        ["position-4", "21247.044711268275"],
        ["position-5", "60"]
    ]) {
        const response = await worker.fetch(
            await signedRequest(
                senderId,
                messageId,
                text,
                secret,
                baseTimestamp + 801 + Number(messageId.split("-")[1])
            ),
            env
        );
        assert.equal(response.status, 200);
    }
    assert.match(
        env.DB.outbound.get("position-5").message_text,
        /Current Loan Position/
    );
    assert.match(
        env.DB.outbound.get("position-5").message_text,
        /Projected Future Interest/
    );
    assert.match(
        env.DB.outbound.get("position-5").message_text,
        /Contractual Remaining Tenure/
    );
    assert.match(
        env.DB.outbound.get("position-5").message_text,
        /Calculated Payoff Tenure/
    );
    assert.match(
        env.DB.outbound.get("position-5").message_text,
        existingFollowUp
    );
    await worker.fetch(
        await signedRequest(
            senderId,
            "position-invalid-4",
            "4",
            secret,
            baseTimestamp + 819
        ),
        env
    );
    assert.match(
        env.DB.outbound.get("position-invalid-4").message_text,
        /Please reply 1, 2 or 3/
    );
    assert.equal(
        env.DB.conversations.get(senderId).state,
        "WAITING_FOR_EXISTING_MENU"
    );

    for (const [messageId, text] of [
        ["rate-1", "2"],
        ["rate-2", "12"]
    ]) {
        const response = await worker.fetch(
            await signedRequest(
                senderId,
                messageId,
                text,
                secret,
                baseTimestamp + 820 + Number(messageId.split("-")[1])
            ),
            env
        );
        assert.equal(response.status, 200);
    }
    assert.match(
        env.DB.outbound.get("rate-2").message_text,
        /Scenario A - Keep EMI unchanged/
    );
    assert.match(
        env.DB.outbound.get("rate-2").message_text,
        /Scenario B - Keep remaining tenure unchanged/
    );
    assert.match(
        env.DB.outbound.get("rate-2").message_text,
        existingFollowUp
    );
    await worker.fetch(
        await signedRequest(
            senderId,
            "rate-invalid-text",
            "unexpected",
            secret,
            baseTimestamp + 839
        ),
        env
    );
    assert.match(
        env.DB.outbound.get("rate-invalid-text").message_text,
        /Please reply 1, 2 or 3/
    );
    assert.equal(
        env.DB.conversations.get(senderId).state,
        "WAITING_FOR_EXISTING_MENU"
    );

    for (const [messageId, text] of [
        ["prepay-1", "3"],
        ["prepay-2", "100000, 12"],
        ["prepay-3", "DONE"]
    ]) {
        const response = await worker.fetch(
            await signedRequest(
                senderId,
                messageId,
                text,
                secret,
                baseTimestamp + 840 + Number(messageId.split("-")[1])
            ),
            env
        );
        assert.equal(response.status, 200);
    }
    assert.match(
        env.DB.outbound.get("prepay-3").message_text,
        /STRATEGY A - Reduce Tenure/
    );
    assert.match(
        env.DB.outbound.get("prepay-3").message_text,
        /STRATEGY B - Reduce EMI/
    );
    assert.match(
        env.DB.outbound.get("prepay-3").message_text,
        existingFollowUp
    );
    await worker.fetch(
        await signedRequest(
            senderId,
            "prepay-invalid-empty",
            " ",
            secret,
            baseTimestamp + 859
        ),
        env
    );
    assert.match(
        env.DB.outbound.get("prepay-invalid-empty").message_text,
        /Please reply 1, 2 or 3/
    );
    assert.equal(
        env.DB.conversations.get(senderId).state,
        "WAITING_FOR_EXISTING_MENU"
    );
    await worker.fetch(
        await signedRequest(
            senderId,
            "prepay-select-1",
            "1",
            secret,
            baseTimestamp + 860
        ),
        env
    );
    assert.equal(
        env.DB.conversations.get(senderId).state,
        "WAITING_FOR_EXISTING_MENU"
    );
    assert.match(
        env.DB.outbound.get("prepay-select-1").message_text,
        /Current Loan Position/
    );
    assert.match(
        env.DB.outbound.get("prepay-select-1").message_text,
        existingFollowUp
    );

    await worker.fetch(
        await signedRequest(
            senderId,
            "prepay-select-2",
            "2",
            secret,
            baseTimestamp + 861
        ),
        env
    );
    assert.equal(
        env.DB.conversations.get(senderId).state,
        "WAITING_FOR_EXISTING_REVISED_RATE"
    );
    await worker.fetch(
        await signedRequest(
            senderId,
            "prepay-select-2-cancel",
            "RESET",
            secret,
            baseTimestamp + 862
        ),
        env
    );
}

async function verifyPrepaymentValidation(context) {
    const { worker, secret, baseTimestamp, env } = context;
    const senderId = "test-sender-11";
    const originalSetTimeout = globalThis.setTimeout;

    globalThis.setTimeout = callback => {
        callback();
        return 0;
    };

    try {
        async function send(messageId, text, offset) {
            const response = await worker.fetch(
                await signedRequest(
                    senderId,
                    messageId,
                    text,
                    secret,
                    baseTimestamp + offset
                ),
                env
            );
            assert.equal(response.status, 200);
        }

        async function startPlan(prefix, offset, snapshot = {}) {
            const {
                outstanding = "1000000",
                rate = "10",
                emi = "21247.044711268275",
                tenure = "60"
            } = snapshot;

            for (const [index, text] of [
                "RESET",
                "2",
                "3",
                outstanding,
                rate,
                emi,
                tenure
            ].entries()) {
                await send(`${prefix}-${index}`, text, offset + index);
            }
            assert.equal(
                env.DB.conversations.get(senderId).state,
                "WAITING_FOR_PREPAYMENT_EVENT"
            );
        }

        await startPlan("validation-valid", 1_100);
        await send("validation-valid-one", "100000, 12", 1_108);
        assert.equal(
            JSON.parse(env.DB.conversations.get(senderId).state_data)
                .prepayments.length,
            1,
            "A valid individual prepayment is retained."
        );
        await send("validation-valid-two", "50000, 12", 1_109);
        assert.equal(
            JSON.parse(env.DB.conversations.get(senderId).state_data)
                .prepayments.length,
            2,
            "Multiple prepayments in the same installment are retained."
        );
        await send("validation-valid-done", "DONE", 1_110);
        assert.match(
            env.DB.outbound.get("validation-valid-done").message_text,
            /Multiple Prepayment Comparison/
        );

        await startPlan("validation-equal", 1_120);
        await send("validation-equal-event", "1000000, 12", 1_128);
        assert.match(
            env.DB.outbound.get("validation-equal-event").message_text,
            /Prepayment added/
        );
        await send("validation-equal-done", "DONE", 1_129);
        assert.match(
            env.DB.outbound.get("validation-equal-done").message_text,
            /Multiple Prepayment Comparison/
        );

        await startPlan("validation-total", 1_140);
        await send("validation-total-first", "600000, 12", 1_148);
        await send("validation-total-over", "500000, 24", 1_149);
        assert.match(
            env.DB.outbound.get("validation-total-over").message_text,
            /total of all entries cannot exceed the outstanding balance/i
        );
        assert.deepEqual(
            JSON.parse(env.DB.conversations.get(senderId).state_data)
                .prepayments,
            [{ installmentNumber: 12, amount: 600000 }],
            "An over-total event must not be retained."
        );

        await startPlan("validation-individual", 1_160);
        await send("validation-individual-over", "1000001, 12", 1_168);
        assert.match(
            env.DB.outbound.get("validation-individual-over").message_text,
            /Each prepayment cannot exceed the outstanding balance/
        );

        for (const [index, [suffix, text]] of [
            ["installment", "100000, 61"],
            ["zero", "0, 12"],
            ["negative", "-1, 12"],
            ["numeric", "not-a-number, 12"]
        ].entries()) {
            await send(`validation-${suffix}`, text, 1_170 + index);
            assert.match(
                env.DB.outbound.get(`validation-${suffix}`).message_text,
                /Check the Prepayment/
            );
        }

        await startPlan("validation-maximum", 1_200, {
            outstanding: "100 crore",
            rate: "0",
            emi: "1",
            tenure: "1"
        });
        await send("validation-maximum-event", "100 crore, 1", 1_208);
        assert.match(
            env.DB.outbound.get("validation-maximum-event").message_text,
            /Prepayment added/
        );
        await send("validation-maximum-done", "DONE", 1_209);
        assert.match(
            env.DB.outbound.get("validation-maximum-done").message_text,
            /Multiple Prepayment Comparison/
        );
    } finally {
        globalThis.setTimeout = originalSetTimeout;
    }
}

async function verifyLeaseFencing(context) {
    const {
        worker, senderIds, secret, baseTimestamp, env, sentMessages,
        queuedSendResponses
    } = context;
    const senderForFencing = senderIds[6];
    const fencingStart = await worker.fetch(
        await signedRequest(
            senderForFencing,
            "fencing-start",
            "HI",
            secret,
            baseTimestamp + 700
        ),
        env
    );
    assert.equal(fencingStart.status, 200);
    await worker.fetch(
        await signedRequest(
            senderForFencing,
            "fencing-select-new",
            "1",
            secret,
            baseTimestamp + 700
        ),
        env
    );

    let notifyPausedBatch;
    let releasePausedBatch;
    const pausedBatchReached = new Promise(resolve => {
        notifyPausedBatch = resolve;
    });
    const pausedBatchGate = new Promise(resolve => {
        releasePausedBatch = resolve;
    });
    env.DB.pauseNextOutboundBatch = {
        onReached: notifyPausedBatch,
        continue: pausedBatchGate
    };

    const sentBeforeTakeover = sentMessages.length;
    const staleWorkerRequest = await signedRequest(
        senderForFencing,
        "fencing-stale-amount",
        "500000",
        secret,
        baseTimestamp + 701
    );
    const staleWorkerPromise = worker.fetch(staleWorkerRequest, env);
    await pausedBatchReached;

    const senderLock = env.DB.senderProcessing.get(senderForFencing);
    assert.ok(senderLock?.lock_token);
    senderLock.locked_until = 0;

    const takeoverResponse = await worker.fetch(
        await signedRequest(
            senderForFencing,
            "fencing-reset",
            "RESET",
            secret,
            baseTimestamp + 702
        ),
        env
    );
    assert.equal(takeoverResponse.status, 200);

    releasePausedBatch();
    assert.equal((await staleWorkerPromise).status, 200);
    assert.equal(
        env.DB.conversations.get(senderForFencing).state,
        "WAITING_FOR_MAIN_MENU",
        "A stale lease owner must not overwrite the takeover's RESET."
    );
    assert.equal(
        env.DB.inbox.get("fencing-stale-amount").status,
        "completed"
    );
    assert.equal(env.DB.inbox.get("fencing-reset").status, "completed");
    assert.equal(
        sentMessages.length,
        sentBeforeTakeover + 2,
        "The stale owner must not send a reply after losing its lease."
    );

    const senderForStaleSend = senderIds[9];
    await worker.fetch(
        await signedRequest(
            senderForStaleSend,
            "stale-send-start",
            "HI",
            secret,
            baseTimestamp + 705
        ),
        env
    );
    await worker.fetch(
        await signedRequest(
            senderForStaleSend,
            "stale-send-select-new",
            "1",
            secret,
            baseTimestamp + 705
        ),
        env
    );

    let notifyPausedSend;
    let releasePausedSend;
    const pausedSendReached = new Promise(resolve => {
        notifyPausedSend = resolve;
    });
    const pausedSendGate = new Promise(resolve => {
        releasePausedSend = resolve;
    });
    context.pauseNextSend = {
        senderId: senderForStaleSend,
        onReached: notifyPausedSend,
        continue: pausedSendGate
    };
    const sentBeforeStaleSend = sentMessages.length;
    const staleSendPromise = worker.fetch(
        await signedRequest(
            senderForStaleSend,
            "stale-send-message",
            "500000",
            secret,
            baseTimestamp + 706
        ),
        env
    );
    await pausedSendReached;

    env.DB.senderProcessing.get(senderForStaleSend).locked_until = 0;
    queuedSendResponses.push({
        status: 503,
        body: "takeover send failure"
    });
    let takeoverRetryTask;
    await worker.scheduled({}, env, {
        waitUntil(promise) {
            takeoverRetryTask = promise;
        }
    });
    await takeoverRetryTask;
    assert.equal(
        env.DB.inbox.get("stale-send-message").status,
        "reply_pending"
    );
    assert.equal(
        env.DB.outbound.get("stale-send-message").attempt_count,
        1
    );

    releasePausedSend();
    assert.equal((await staleSendPromise).status, 200);
    assert.equal(
        env.DB.inbox.get("stale-send-message").status,
        "reply_pending",
        "A stale send completion must not mark the message completed."
    );
    assert.equal(
        env.DB.outbound.get("stale-send-message").status,
        "pending"
    );
    assert.equal(
        sentMessages.length,
        sentBeforeStaleSend + 1,
        "The paused request may have reached Meta despite losing its lease."
    );

    env.DB.outbound.get("stale-send-message").next_attempt_at = 0;
    let staleSendRecoveryTask;
    await worker.scheduled({}, env, {
        waitUntil(promise) {
            staleSendRecoveryTask = promise;
        }
    });
    await staleSendRecoveryTask;
    assert.equal(
        env.DB.inbox.get("stale-send-message").status,
        "completed"
    );
    assert.equal(
        sentMessages.length,
        sentBeforeStaleSend + 2,
        "Recovery retains at-least-once delivery after a lost lease."
    );
}

async function verifyTerminalDeliveryFailures(context) {
    const {
        worker, senderIds, secret, baseTimestamp, env, queuedSendResponses
    } = context;
    const senderForPermanentFailure = senderIds[7];
    queuedSendResponses.push({
        status: 400,
        body: JSON.stringify({
            error: {
                message: "Invalid recipient",
                code: 100,
                is_transient: false
            }
        })
    });
    const permanentFailureResponse = await worker.fetch(
        await signedRequest(
            senderForPermanentFailure,
            "permanent-send-failure",
            "HI",
            secret,
            baseTimestamp + 710
        ),
        env
    );
    assert.equal(permanentFailureResponse.status, 200);
    assert.equal(
        env.DB.inbox.get("permanent-send-failure").status,
        "failed"
    );
    assert.equal(
        env.DB.outbound.get("permanent-send-failure").status,
        "failed"
    );
    assert.match(
        env.DB.outbound.get("permanent-send-failure").last_error,
        /400/
    );

    const resetAfterPermanentFailure = await worker.fetch(
        await signedRequest(
            senderForPermanentFailure,
            "reset-after-permanent-failure",
            "RESET",
            secret,
            baseTimestamp + 711
        ),
        env
    );
    assert.equal(resetAfterPermanentFailure.status, 200);
    assert.equal(
        env.DB.inbox.get("reset-after-permanent-failure").status,
        "completed",
        "A permanent send error must not block later messages."
    );
    assert.equal(
        env.DB.conversations.get(senderForPermanentFailure).state,
        "WAITING_FOR_MAIN_MENU"
    );

    const senderForRetryExhaustion = senderIds[8];
    await worker.fetch(
        await signedRequest(
            senderForRetryExhaustion,
            "retry-exhaustion-start",
            "HI",
            secret,
            baseTimestamp + 720
        ),
        env
    );
    await worker.fetch(
        await signedRequest(
            senderForRetryExhaustion,
            "retry-exhaustion-select-new",
            "1",
            secret,
            baseTimestamp + 720
        ),
        env
    );
    queuedSendResponses.push({
        status: 503,
        body: "temporary send failure"
    });
    await worker.fetch(
        await signedRequest(
            senderForRetryExhaustion,
            "retry-exhaustion-message",
            "500000",
            secret,
            baseTimestamp + 721
        ),
        env
    );
    env.DB.outbound.get("retry-exhaustion-message").attempt_count = 7;
    env.DB.outbound.get("retry-exhaustion-message").next_attempt_at = 0;
    queuedSendResponses.push({
        status: 503,
        body: "temporary send failure"
    });

    let exhaustedRetryTask;
    await worker.scheduled({}, env, {
        waitUntil(promise) {
            exhaustedRetryTask = promise;
        }
    });
    await exhaustedRetryTask;
    assert.equal(
        env.DB.inbox.get("retry-exhaustion-message").status,
        "failed",
        "Transient failures must reach a terminal state at the retry limit."
    );

    const resetAfterExhaustion = await worker.fetch(
        await signedRequest(
            senderForRetryExhaustion,
            "reset-after-retry-exhaustion",
            "RESET",
            secret,
            baseTimestamp + 722
        ),
        env
    );
    assert.equal(resetAfterExhaustion.status, 200);
    assert.equal(
        env.DB.inbox.get("reset-after-retry-exhaustion").status,
        "completed",
        "Exhausted retries must not block later messages."
    );
}

async function verifyPendingReplyRecovery(context) {
    const {
        worker, senderIds, secret, baseTimestamp, env
    } = context;
    const senderForPersistenceFailure = senderIds[4];
    env.DB.failNextBatch = true;
    const persistenceFailureResponse = await worker.fetch(
        await signedRequest(
            senderForPersistenceFailure,
            "persistence-failure",
            "HI",
            secret,
            baseTimestamp + 350
        ),
        env
    );
    assert.equal(persistenceFailureResponse.status, 503);
    assert.equal(env.DB.inbox.has("persistence-failure"), false);

    const persistenceRetryResponse = await worker.fetch(
        await signedRequest(
            senderForPersistenceFailure,
            "persistence-failure",
            "HI",
            secret,
            baseTimestamp + 350
        ),
        env
    );
    assert.equal(persistenceRetryResponse.status, 200);
    assert.equal(
        env.DB.inbox.get("persistence-failure").status,
        "completed"
    );

    const senderForRetry = senderIds[3];
    await worker.fetch(
        await signedRequest(
            senderForRetry,
            "pending-retry-start",
            "HI",
            secret,
            baseTimestamp + 399
        ),
        env
    );
    await worker.fetch(
        await signedRequest(
            senderForRetry,
            "pending-retry-select-new",
            "1",
            secret,
            baseTimestamp + 399
        ),
        env
    );
    context.failedSendsRemaining = 1;
    const failedSendResponse = await worker.fetch(
        await signedRequest(
            senderForRetry,
            "temporary-send-failure",
            "500000",
            secret,
            baseTimestamp + 400
        ),
        env
    );

    assert.equal(failedSendResponse.status, 200);
    assert.equal(
        env.DB.conversations.get(senderForRetry).state,
        "WAITING_FOR_RATE",
        "Conversation state and pending reply should commit together."
    );
    assert.equal(
        env.DB.inbox.get("temporary-send-failure").status,
        "reply_pending"
    );
    assert.equal(
        env.DB.outbound.get("temporary-send-failure").status,
        "pending"
    );

    const duplicateFailedResponse = await worker.fetch(
        await signedRequest(
            senderForRetry,
            "temporary-send-failure",
            "500000",
            secret,
            baseTimestamp + 400
        ),
        env
    );

    assert.equal(duplicateFailedResponse.status, 200);
    assert.equal(
        env.DB.conversations.get(senderForRetry).state,
        "WAITING_FOR_RATE",
        "Retrying a pending reply must not apply the input a second time."
    );

    env.DB.outbound.get("temporary-send-failure").next_attempt_at = 0;
    let scheduledTask;
    await worker.scheduled({}, env, {
        waitUntil(promise) {
            scheduledTask = promise;
        }
    });
    await scheduledTask;

    assert.equal(
        env.DB.outbound.get("temporary-send-failure").status,
        "sent"
    );
    assert.equal(
        env.DB.inbox.get("temporary-send-failure").status,
        "completed"
    );
    assert.equal(
        env.DB.conversations.get(senderForRetry).state,
        "WAITING_FOR_RATE"
    );
}

async function verifyFinalResultRecovery(context) {
    const {
        worker, senderIds, secret, baseTimestamp, env
    } = context;
    const senderForFinalResult = senderIds[5];
    for (const [index, text] of ["HI", "1", "500000", "9.5"].entries()) {
        const response = await worker.fetch(
            await signedRequest(
                senderForFinalResult,
                `final-flow-${index}`,
                text,
                secret,
                baseTimestamp + 600 + index
            ),
            env
        );
        assert.equal(response.status, 200);
    }

    context.failedSendsRemaining = 1;
    const finalMessageRequest = await signedRequest(
        senderForFinalResult,
        "final-tenure",
        "60",
        secret,
        baseTimestamp + 603
    );
    const failedFinalResponse = await worker.fetch(finalMessageRequest, env);
    assert.equal(failedFinalResponse.status, 200);
    assert.equal(
        env.DB.conversations.get(senderForFinalResult)?.state,
        "WAITING_FOR_NEW_LOAN_RESULT",
        "The completed calculation should offer post-result choices."
    );
    assert.equal(
        env.DB.outbound.get("final-tenure").message_text.includes("Monthly EMI"),
        true
    );
    assert.match(
        env.DB.outbound.get("final-tenure").message_text,
        /1 - Calculate another new loan/
    );
    assert.match(
        env.DB.outbound.get("final-tenure").message_text,
        /2 - Analyse an existing loan/
    );
    assert.match(
        env.DB.outbound.get("final-tenure").message_text,
        /3 - Main menu/
    );
    assert.equal(
        env.DB.inbox.get("final-tenure").status,
        "reply_pending"
    );

    const finalDuplicateResponse = await worker.fetch(
        await signedRequest(
            senderForFinalResult,
            "final-tenure",
            "60",
            secret,
            baseTimestamp + 603
        ),
        env
    );
    assert.equal(finalDuplicateResponse.status, 200);
    assert.equal(
        env.DB.conversations.get(senderForFinalResult)?.state,
        "WAITING_FOR_NEW_LOAN_RESULT",
        "Retrying a pending result must not recreate or advance the conversation."
    );

    env.DB.outbound.get("final-tenure").next_attempt_at = 0;
    let finalRetryTask;
    await worker.scheduled({}, env, {
        waitUntil(promise) {
            finalRetryTask = promise;
        }
    });
    await finalRetryTask;
    assert.equal(env.DB.outbound.get("final-tenure").status, "sent");
    assert.equal(env.DB.inbox.get("final-tenure").status, "completed");
    assert.equal(
        env.DB.conversations.get(senderForFinalResult)?.state,
        "WAITING_FOR_NEW_LOAN_RESULT"
    );
}

async function verifyAccessControl(context) {
    const { worker, secret, baseTimestamp, env, sentMessages } = context;
    const sentBeforeUnauthorized = sentMessages.length;
    const unauthorizedResponse = await worker.fetch(
        await signedRequest(
            "not-allowed",
            "unauthorized-event",
            "HI",
            secret,
            baseTimestamp + 500
        ),
        env
    );

    assert.equal(unauthorizedResponse.status, 200);
    assert.equal(sentMessages.length, sentBeforeUnauthorized);
    assert.equal(env.DB.conversations.has("not-allowed"), false);
    assert.equal(env.DB.inbox.has("unauthorized-event"), false);
}

async function main() {
    assert.ok(process.argv[2], "Pass the bundled Worker module path.");
    const workerPath = path.resolve(process.argv[2]);
    const { default: worker } = await import(pathToFileURL(workerPath).href);
    const senderIds = Array.from({ length: 16 }, (_, index) => `test-sender-${index}`);
    const secret = "local-worker-simulation-secret";
    const baseTimestamp = Date.now();
    const env = {
        ALLOWED_INSTAGRAM_SENDER_IDS: senderIds.join(","),
        BOT_ACCESS_MODE: "TESTERS",
        META_ACCESS_TOKEN: "local-test-token",
        META_APP_SECRET: secret,
        DB: new MemoryD1()
    };
    const context = {
        worker,
        senderIds,
        secret,
        baseTimestamp,
        env,
        sentMessages: [],
        failedSendsRemaining: 0,
        queuedSendResponses: [],
        pauseNextSend: null
    };
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async (url, options) => {
        const requestBody = JSON.parse(options.body);
        const sentMessage = {
            url: String(url),
            ...requestBody
        };

        if (
            context.pauseNextSend &&
            sentMessage.recipient.id === context.pauseNextSend.senderId
        ) {
            const pause = context.pauseNextSend;
            context.pauseNextSend = null;
            pause.onReached();
            await pause.continue;
        }

        if (context.failedSendsRemaining > 0) {
            context.failedSendsRemaining--;
            return new Response("temporary send failure", { status: 503 });
        }

        if (context.queuedSendResponses.length > 0) {
            const queuedResponse = context.queuedSendResponses.shift();
            return new Response(queuedResponse.body, {
                status: queuedResponse.status
            });
        }

        context.sentMessages.push(sentMessage);
        return new Response(null, { status: 200 });
    };

    try {
        await verifyConcurrentDeliveryAndOrdering(context);
        await verifyExistingLoanFlows(context);
        await verifyPrepaymentValidation(context);
        await verifyLeaseFencing(context);
        await verifyTerminalDeliveryFailures(context);
        await verifyPendingReplyRecovery(context);
        await verifyFinalResultRecovery(context);
        await verifyAccessControl(context);
    } finally {
        globalThis.fetch = originalFetch;
    }

    console.log(
        "Worker reliability simulation passed (16 senders, duplicate delivery, " +
        "same-sender ordering, lease fencing, bounded send retries, and access control)."
    );
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
