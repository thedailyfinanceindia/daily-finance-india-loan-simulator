import { formatINR } from "./scenario_view.js";

export function showResultUpdate() {
    const results = document.getElementById("results");
    results.classList.remove("result-updated");
    void results.offsetWidth;
    results.classList.add("result-updated");
}

export function animateEmi(targetValue) {
    const emiElement = document.getElementById("monthly-emi");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    emiElement.textContent = formatINR(targetValue);
    if (reducedMotion) return;
    emiElement.classList.remove("emi-updated");
    void emiElement.offsetWidth;
    emiElement.classList.add("emi-updated");
}

export function renderTenureComparison(loanCalculator, principal, annualRate, tenureYears) {
    const container = document.getElementById("tenure-comparison");
    const currentTenure = tenureYears * 12;
    const alternatives = [
        Math.max(12, currentTenure - 60),
        currentTenure,
        Math.min(600, currentTenure + 60)
    ].filter((value, index, values) => value > 0 &&
        value <= 600 && values.indexOf(value) === index);

    try {
        const comparisons = loanCalculator.compareLoanTenures(
            principal,
            annualRate,
            alternatives
        );
        container.replaceChildren();
        comparisons.forEach(comparison => {
            const card = document.createElement("article");
            card.className = "comparison-card";
            if (comparison.tenureMonths === currentTenure) {
                card.classList.add("featured");
            }

            const heading = document.createElement("h3");
            heading.textContent =
                `${comparison.tenureMonths / 12} year${comparison.tenureMonths === 12 ? "" : "s"}`;
            const details = document.createElement("dl");
            [
                ["Monthly EMI", formatINR(comparison.monthlyEmi)],
                ["Total interest", formatINR(comparison.totalInterest)],
                ["Total repayment", formatINR(comparison.totalRepayment)]
            ].forEach(([label, value]) => {
                const row = document.createElement("div");
                const term = document.createElement("dt");
                term.textContent = label;
                const metric = document.createElement("dd");
                metric.textContent = value;
                row.append(term, metric);
                details.append(row);
            });
            card.append(heading, details);
            container.append(card);
        });
    } catch (error) {
        container.textContent =
            "Tenure comparison is unavailable for these loan details.";
    }
}

export function renderWhatIf(loanCalculator, principal, annualRate) {
    const container = document.getElementById("what-if-results");
    const basis = document.getElementById("what-if-basis");
    const tenureA = Number(document.getElementById("what-if-tenure-a").value);
    const tenureB = Number(document.getElementById("what-if-tenure-b").value);

    if (!loanCalculator || tenureA === tenureB) {
        container.innerHTML =
            '<p class="what-if-difference">Choose two different tenures to compare the trade-off.</p>';
        return;
    }

    try {
        const comparisons = loanCalculator.compareLoanTenures(
            principal,
            annualRate,
            [tenureA * 12, tenureB * 12]
        );
        const cards = comparisons.map(comparison => {
            const card = document.createElement("article");
            card.className = "what-if-card";
            const heading = document.createElement("h3");
            heading.textContent =
                `${comparison.tenureMonths / 12}-year loan`;

            const details = document.createElement("dl");
            [
                ["Monthly EMI", formatINR(comparison.monthlyEmi)],
                ["Total interest", formatINR(comparison.totalInterest)],
                ["Total repayment", formatINR(comparison.totalRepayment)]
            ].forEach(([label, value]) => {
                const row = document.createElement("div");
                const term = document.createElement("dt");
                term.textContent = label;
                const metric = document.createElement("dd");
                metric.textContent = value;
                row.append(term, metric);
                details.append(row);
            });
            card.append(heading, details);
            return card;
        });

        const interestDifference =
            comparisons[1].totalInterest - comparisons[0].totalInterest;
        const emiDifference =
            comparisons[0].monthlyEmi - comparisons[1].monthlyEmi;
        const lowerCostIndex =
            comparisons[0].totalRepayment <= comparisons[1].totalRepayment
                ? 0
                : 1;
        cards[lowerCostIndex].classList.add("lower-cost");

        const difference = document.createElement("p");
        difference.className = "what-if-difference";
        const lowerCost = comparisons[lowerCostIndex];
        difference.textContent =
            `The ${lowerCost.tenureMonths / 12}-year scenario repays less interest overall. ` +
            `It has a ${formatINR(Math.abs(emiDifference))} EMI difference ` +
            `between the two scenarios, with an interest difference of ` +
            `${formatINR(Math.abs(interestDifference))}.`;

        container.replaceChildren(...cards, difference);
        basis.textContent =
            `${formatINR(principal)} principal at ${annualRate}%`;
    } catch (error) {
        container.innerHTML =
            '<p class="what-if-difference">This comparison is unavailable for the entered loan details.</p>';
    }
}

export function renderBreakdown(principal, result) {
    const principalShare = result.totalRepayment > 0
        ? principal / result.totalRepayment * 100
        : 0;
    const interestShare = 100 - principalShare;
    const principalBar = document.getElementById("principal-bar");
    const interestBar = document.getElementById("interest-bar");
    principalBar.style.width = `${principalShare}%`;
    interestBar.style.width = `${interestShare}%`;
    document.getElementById("cost-bar").setAttribute(
        "aria-label",
        `Principal ${principalShare.toFixed(1)} percent, interest ${interestShare.toFixed(1)} percent`
    );
    document.getElementById("principal-share").textContent =
        `${principalShare.toFixed(1)}%`;
    document.getElementById("interest-share").textContent =
        `${interestShare.toFixed(1)}%`;
    document.getElementById("principal-value").textContent =
        formatINR(principal);
    document.getElementById("interest-value").textContent =
        formatINR(result.totalInterest);

    const interestRatio = principal > 0
        ? result.totalInterest / principal
        : 0;
    document.getElementById("interest-insight").textContent =
        `You pay ${formatINR(result.totalInterest)} in interest over the life of this loan.`;
    document.getElementById("tenure-insight").textContent =
        `Interest adds ${interestRatio.toFixed(2)} times the amount borrowed to the original principal.`;
}

export function clearCalculatedOutput() {
    document.getElementById("principal-result").textContent = "—";
    document.getElementById("interest-result").textContent = "—";
    document.getElementById("repayment-result").textContent = "—";
    document.getElementById("principal-share").textContent = "—";
    document.getElementById("interest-share").textContent = "—";
    document.getElementById("principal-value").textContent = "—";
    document.getElementById("interest-value").textContent = "—";
    document.getElementById("interest-insight").textContent =
        "Enter valid loan details to see how much interest you will pay.";
    document.getElementById("tenure-insight").textContent = "";
    document.getElementById("tenure-comparison").innerHTML =
        '<p class="comparison-placeholder">Enter valid loan details to compare repayment options.</p>';
}
