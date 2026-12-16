# Rupees, GST, loans and growth

These three tools take typed inputs. Calculations run in the tab using integer paise and exact ratios. There is no rate lookup, account, saved calculator history or document request. The examples are editable.

Use **Tab** to move between controls, arrow keys to change a radio choice and **Enter** in an amount field to run. **Ctrl+Enter** or **⌘+Enter** also runs the tool. Editing an input removes the previous result links. **Clear** resets the calculator, including inactive modes. Copies, downloads and any results explicitly kept in the tab workspace are separate from the current form.

## Amounts and rates

- Enter digits `0–9`, optionally with Indian commas and a decimal point. For example, `00123456.7`, `1,23,456.70` and `₹ 1,23,456.70` give **₹1,23,456.70**. Commas group the last three digits and then pairs from the right, with one or two digits in the leftmost group. Leading zeros have no effect on the value.
- Outer whitespace is ignored. Each field is limited to 64 characters after trimming. A decimal point requires digits on both sides. Wrong grouping (`123,456`, `1,234,567`), spaces between digits, exponents, percentage symbols and extra punctuation are rejected.
- Amounts round to two decimal places before calculation. A half-paisa rounds away from zero. The largest **input magnitude after rounding** is ₹9,99,99,99,99,99,999.99 (14 whole rupee digits). A carry beyond that range is rejected. Calculated totals can be larger.
- Only Rupees in words accepts a leading `-`, placed before any `₹`. The other tools reject negative amounts even if they would round to zero. Enter rates as non-negative percentages from 0 through 100 with at most four decimal places, e.g. `8.125`. The tools do not model negative returns.

## Rupees in words · `#/rupees`

The English wording and grouped amount use the same rounded value. One lakh is 1,00,000 and one crore is 1,00,00,000. Larger amounts use multiples of crore. The output uses *rupee* / *rupees* and *paisa* / *paise*. A zero component is omitted unless the entire amount is zero.

| Input | Amount | Words |
| --- | --- | --- |
| `-0.004` | ₹0.00 | Zero rupees only |
| `-0.005` | -₹0.01 | Minus one paisa only |
| `1.005` | ₹1.01 | One rupee and one paisa only |
| `99,99,999.995` | ₹1,00,00,000.00 | One crore rupees only |

**Copy amount** and **Copy words** copy the two parts separately. If clipboard access fails, the chosen text is selected for manual copying. **Copy text** and `rupees.txt` include both lines.

## GST calculator · `#/gst`

This is a single-price estimate. The rate and tax treatment are user choices. The default 18% is an example; check the rate and treatment for the transaction.

Let `r` be the entered percentage. Round the **tax once** to the nearest paisa, halves up:

- **Exclusive**: the entered price is the base. `GST = round(base × r / 100)`. `Total = base + GST`.
- **Inclusive**: the entered price is the total. `GST = round(total × r / (100 + r))`. `Base = total − GST`. Subtracting the rounded tax preserves the inclusive total even on a half-paisa tie.
- **CGST + SGST**: split whole paise equally. CGST gets the extra paisa if GST is odd. **IGST**: allocate all of GST to IGST.

For example, 7.5% on ₹1,234.56 gives ₹92.59 GST (₹46.30 CGST + ₹46.29 SGST) and ₹1,327.15 total. Starting from that inclusive price gives the same base. The text report includes the chosen formula and allocation.

## Loans & growth · `#/finance`

All results are hypothetical. The loan and growth models use a fixed nominal annual rate divided by the number of periods per year. They exclude day-count adjustments and rate changes.

### EMI and Compare loans

Enter a positive principal `P`, annual interest, 1–600 whole months `n` and upfront fees (enter `0` for none). Payments are due at month-end. With monthly rate `i = annual percentage / 1200`, the regular EMI is `P × i / (1 − (1 + i)⁻ⁿ)`, or `P / n` at zero interest.

Round the EMI and each month's interest (`opening balance × i`) to paise, halves up. The payment less interest reduces principal. Never pay more than the outstanding principal plus interest. The last instalment clears the balance, so it can differ from the EMI or occur early. A rounded EMI that cannot reduce principal is rejected. Try a shorter term or a larger principal.

Fees are paid separately at the start. **Total instalments** = principal + interest. **Financing cost** = interest + fees. **Total outlay** = principal + interest + fees. The comparison shows B minus A, including the rate difference in percentage points, and calls out different principal amounts.

For ₹1,000 over 12 months at 12% with ₹15.50 fees, the EMI is ₹88.85, the last payment ₹88.84, interest ₹66.19 and outlay ₹1,081.69.

Expand each **repayment schedule** with **Enter** or **Space**. Focus its scroll area to inspect rows and columns with the keyboard. **Include repayment schedules as CSV** adds a file per loan with month, opening balance, instalment, principal, interest and closing balance. CSV values are ungrouped rupees with two decimal places. Upfront fees are in the text report and outside the schedule.

### SIP and Compound growth

Choose 1–50 whole years. **SIP** starts at zero with a regular contribution. **Compound growth** accepts an initial investment and optional regular contribution (`0` for a lump sum alone). At least one amount must be positive. The frequency sets both contributions and compounding: monthly, quarterly, half-yearly or yearly.

For `m` periods per year, `i = annual percentage / (100 × m)` and `n = years × m`. The initial investment grows by `(1 + i)ⁿ`. An end-of-period contribution `C` adds `C × ((1 + i)ⁿ − 1) / i` to the final value. Beginning contributions earn one extra period, multiplying that contribution term by `1 + i`. At zero return, the contribution term is `C × n`.

There is no intermediate rounding of growth. Round the final value to paise and subtract all contributions, including the initial investment, to get the estimated gain. No fees, taxes, inflation or withdrawals are modelled. Actual returns can vary.

For ₹1,000 monthly over one year at 12%, the ₹12,000 contributed becomes ₹12,682.50 at end-of-month timing or ₹12,809.33 at beginning-of-month timing. A ₹10,000 lump sum at 10% compounded yearly for two years becomes ₹12,100.

## Coverage

`src/utilities/finance-*.test.ts` covers arithmetic, range and malformed inputs, mode changes, reports, cancellation and clipboard fallback. `e2e/finance.spec.ts` defines synthetic browser workflows at 320 px, with keyboard, download, request, storage and CSP checks. Its clipboard boundary is simulated.
