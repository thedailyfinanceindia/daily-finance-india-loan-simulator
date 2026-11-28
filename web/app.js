import { formatINR } from "./scenario_view.js";
import { initializeScenarioPlanner } from "./scenario_planner.js";
import { initializeLoanControls } from "./app_controls.js";
import {
    animateEmi,
    clearCalculatedOutput,
    renderBreakdown,
    renderTenureComparison,
    renderWhatIf,
    showResultUpdate
} from "./loan_view.js";

const errorMessage = document.getElementById("error-message");
const results = document.getElementById("results");
const enableScenarioPlanner = initializeScenarioPlanner();
let loanCalculator = null;
let loanInputsEdited = false;

function calculateLoan() {
    loanInputsEdited = true;
    errorMessage.textContent = "";
    document.getElementById("principal-error").textContent = "";
    results.hidden = true;
    clearCalculatedOutput();

    const loanInputIds = ["principal", "interest-rate", "tenure"];
    if (loanInputIds.some(id =>
        document.getElementById(id).value.trim() === ""
    )) {
        return;
    }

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
        animateEmi(result.monthlyEmi);
        document.getElementById("principal-result").textContent =
            formatINR(principal);
        document.getElementById("interest-result").textContent =
            formatINR(result.totalInterest);
        document.getElementById("repayment-result").textContent =
            formatINR(result.totalRepayment);
        results.hidden = false;
        renderBreakdown(principal, result);
        renderTenureComparison(loanCalculator, principal, annualRate, tenureYears);
        renderWhatIf(loanCalculator, principal, annualRate);
        showResultUpdate();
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
        enableScenarioPlanner(loanCalculator);
        if (loanInputsEdited) calculateLoan();
    } catch (error) {
        console.error("WebAssembly initialization failed:", error);
        errorMessage.textContent =
            "The calculator could not be loaded. Please refresh the page.";
    }
}

initializeLoanControls({
    calculateLoan,
    onWhatIfChange: () => {
        const principal = Number(document.getElementById("principal").value);
        const annualRate = Number(document.getElementById("interest-rate").value);
        if (loanCalculator &&
            Number.isFinite(principal) && principal > 0 &&
            Number.isFinite(annualRate) && annualRate >= 0 && annualRate <= 100) {
            renderWhatIf(loanCalculator, principal, annualRate);
        }
    }
});

initializeCalculator();
