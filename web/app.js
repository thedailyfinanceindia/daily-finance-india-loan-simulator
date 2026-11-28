import { formatINR } from "./scenario_view.js";
import { initializeScenarioPlanner } from "./scenario_planner.js";

const form = document.getElementById("loan-form");
const calculateButton = document.getElementById("calculate-button");
const errorMessage = document.getElementById("error-message");
const results = document.getElementById("results");
const enableScenarioPlanner = initializeScenarioPlanner();
let loanCalculator = null;

function syncRange(numberId, rangeId) {
    const numberInput = document.getElementById(numberId);
    const rangeInput = document.getElementById(rangeId);
    numberInput.addEventListener("input", () => {
        const value = Number(numberInput.value);
        if (Number.isFinite(value) && value >= Number(rangeInput.min) &&
            value <= Number(rangeInput.max)) {
            rangeInput.value = String(value);
        }
    });
    rangeInput.addEventListener("input", () => {
        numberInput.value = rangeInput.value;
        numberInput.dispatchEvent(new Event("input", { bubbles: true }));
        if (!numberInput.closest("form").querySelector(":invalid")) {
            form.requestSubmit();
        }
    });
}

function renderTenureComparison(principal, annualRate, tenureYears) {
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

function renderBreakdown(principal, result) {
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

    const interestRatio = principal > 0
        ? result.totalInterest / principal
        : 0;
    document.getElementById("interest-insight").textContent =
        `You pay ${formatINR(result.totalInterest)} in interest over the life of this loan.`;
    document.getElementById("tenure-insight").textContent =
        `Interest adds ${interestRatio.toFixed(2)} times the amount borrowed to the original principal.`;
}

function calculateLoan() {
    errorMessage.textContent = "";
    document.getElementById("principal-error").textContent = "";
    results.hidden = true;

    if (!loanCalculator) {
        errorMessage.textContent = "Calculator is still loading. Please wait.";
        return;
    }

    const principal = Number(document.getElementById("principal").value);
    const annualRate = Number(document.getElementById("interest-rate").value);
    const tenureYears = Number(document.getElementById("tenure").value);

    if (
        !Number.isFinite(principal) ||
        principal <= 0 ||
        principal > 1_000_000_000
    ) {
        document.getElementById("principal-error").textContent =
            "Enter a valid loan amount.";
        return;
    }

    if (!Number.isFinite(annualRate) || annualRate < 0 || annualRate > 100) {
        errorMessage.textContent = "Enter an interest rate between 0 and 100%.";
        return;
    }

    if (!Number.isInteger(tenureYears) || tenureYears < 1 || tenureYears > 50) {
        errorMessage.textContent = "Enter a whole number of years between 1 and 50.";
        return;
    }

    const tenureMonths = tenureYears * 12;

    try {
        const result = loanCalculator.calculateLoan(
            principal,
            annualRate,
            tenureMonths
        );
        document.getElementById("monthly-emi").textContent =
            formatINR(result.monthlyEmi);
        document.getElementById("principal-result").textContent =
            formatINR(principal);
        document.getElementById("interest-result").textContent =
            formatINR(result.totalInterest);
        document.getElementById("repayment-result").textContent =
            formatINR(result.totalRepayment);
        results.hidden = false;
        renderBreakdown(principal, result);
        renderTenureComparison(principal, annualRate, tenureYears);
    } catch (error) {
        console.error("Loan calculation failed:", error);
        errorMessage.textContent =
            error.message || "Unable to calculate the loan. Check your inputs.";
    }
}

async function initializeCalculator() {
    try {
        if (typeof globalThis.createLoanCalculator !== "function") {
            throw new Error("WebAssembly loader was not found.");
        }

        loanCalculator = await globalThis.createLoanCalculator();
        calculateButton.disabled = false;
        enableScenarioPlanner(loanCalculator);
        calculateLoan();
    } catch (error) {
        console.error("WebAssembly initialization failed:", error);
        errorMessage.textContent =
            "The calculator could not be loaded. Please refresh the page.";
        calculateButton.disabled = true;
    }
}

calculateButton.disabled = true;
initializeCalculator();
syncRange("principal", "principal-range");
syncRange("interest-rate", "interest-range");
syncRange("tenure", "tenure-range");

document.getElementById("reset-button").addEventListener("click", () => {
    document.getElementById("principal").value = "5000000";
    document.getElementById("principal-range").value = "5000000";
    document.getElementById("interest-rate").value = "8.5";
    document.getElementById("interest-range").value = "8.5";
    document.getElementById("tenure").value = "20";
    document.getElementById("tenure-range").value = "20";
    calculateLoan();
});

form.addEventListener("submit", event => {
    event.preventDefault();
    calculateLoan();
});

document.querySelectorAll(".term-button").forEach(button => {
    button.addEventListener("click", () => {
        const expanded = button.getAttribute("aria-expanded") === "true";
        document.querySelectorAll(".term-button").forEach(other => {
            other.setAttribute("aria-expanded", "false");
        });
        button.setAttribute("aria-expanded", expanded ? "false" : "true");
    });
});

document.addEventListener("click", event => {
    if (!event.target.closest(".term-button")) {
        document.querySelectorAll(".term-button").forEach(button => {
            button.setAttribute("aria-expanded", "false");
        });
    }
});

const navLinks = Array.from(document.querySelectorAll(".site-nav a"));
const journeySections = ["loan-calculator", "existing-loan"]
    .map(id => document.getElementById(id))
    .filter(Boolean);

if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
        const visible = entries
            .filter(entry => entry.isIntersecting)
            .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (!visible) return;
        navLinks.forEach(link => {
            const active = link.getAttribute("href") === `#${visible.target.id}`;
            link.classList.toggle("active", active);
            if (active) {
                link.setAttribute("aria-current", "location");
            } else {
                link.removeAttribute("aria-current");
            }
        });
    }, { rootMargin: "-20% 0px -65%", threshold: [0.15, 0.5] });
    journeySections.forEach(section => observer.observe(section));
}
