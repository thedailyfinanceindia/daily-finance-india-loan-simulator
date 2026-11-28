export function initializeLoanControls({ calculateLoan, onWhatIfChange }) {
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
        });
    }

    syncRange("principal", "principal-range");
    syncRange("interest-rate", "interest-range");
    syncRange("tenure", "tenure-range");

    for (const numberId of ["principal", "interest-rate", "tenure"]) {
        document.getElementById(numberId).addEventListener("input", calculateLoan);
    }

    document.getElementById("reset-button").addEventListener("click", () => {
        document.getElementById("principal").value = "5000000";
        document.getElementById("principal-range").value = "5000000";
        document.getElementById("interest-rate").value = "8.5";
        document.getElementById("interest-range").value = "8.5";
        document.getElementById("tenure").value = "20";
        document.getElementById("tenure-range").value = "20";
        calculateLoan();
    });

    for (const id of ["what-if-tenure-a", "what-if-tenure-b"]) {
        document.getElementById(id).addEventListener("change", onWhatIfChange);
    }

    document.getElementById("share-snapshot-button").addEventListener(
        "click",
        async event => {
            const button = event.currentTarget;
            const emi = document.getElementById("monthly-emi").textContent;
            const principal = document.getElementById("principal-result").textContent;
            const interest = document.getElementById("interest-result").textContent;
            const repayment = document.getElementById("repayment-result").textContent;
            const rate = document.getElementById("interest-rate").value;
            const tenure = document.getElementById("tenure").value;
            const summary =
                `Daily Finance India — Loan Snapshot\n` +
                `Loan amount: ${principal}\n` +
                `Interest rate: ${rate}% per year\n` +
                `Tenure: ${tenure} years\n` +
                `Monthly EMI: ${emi}\n` +
                `Total interest: ${interest}\n` +
                `Total repayment: ${repayment}\n\n` +
                `Estimate only; actual lender terms, charges and applicable conditions may differ.`;
            try {
                await navigator.clipboard.writeText(summary);
                button.textContent = "Snapshot copied";
            } catch (error) {
                button.textContent = "Unable to copy";
            }
            window.setTimeout(() => {
                button.textContent = "Copy loan snapshot";
            }, 2200);
        }
    );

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
}
