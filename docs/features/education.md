# Attendance and eligibility

Both tools are in **Applications & exams**. They use entries in the current tab, with no file selection or account. **Run** shows the calculation and creates a plain-text result. Editing the inputs discards the previous result. **Clear** or leaving the tool drops the form and its download link. The app puts no entries, calculations or event labels in requests, routes, logs or persistent storage. A copy you download, share or put on the clipboard can include personal details such as a birth date.

## Attendance · `#/attendance`

Enter classes attended (`A`), classes held (`H`) and the target percentage (`T`). Each class counts equally. The starting target of 75% is editable. The current rate is `100 × A / H`. With no classes held, there is no rate yet. Planned presences add to both counts; planned absences add only to classes held. Blank plans mean zero. The second result checks the end of the plan, not every possible order of those classes.

- Below target, attend `ceil((T × H − 100 × A) / (100 − T))` consecutive classes. Round up because part of a class cannot close the gap.
- At or above target, miss at most `floor((100 × A − T × H) / T)` more classes. Round down because the next absence would drop the rate below target.
- A 0% target places no limit on absences. A 100% target allows no misses and becomes unreachable after an absence.

For example, 7 of 10 at a 75% target needs two more presences (9 of 12). Planning six presences and one absence instead gives 13 of 17, about 76.47%. One further absence would drop that to 13 of 18. Counts are non-negative whole numbers of at most 12 digits. Attended cannot exceed held.

## Eligibility checklist · `#/eligibility`

Choose the checks in the application notice. Only selected groups count. **Pass** and **Fail** compare the supplied values; **Missing** identifies an incomplete rule or entry; **Invalid** identifies inconsistent or malformed values. The report shows each check separately. It is not an official eligibility decision. No rule or category is looked up or inferred.

- **Age:** enter a birth date, cutoff and either or both inclusive limits in completed years. A 29 February birthday advances on 1 March in a non-leap year. A category relaxation adds whole years only to the maximum. Each age limit and adjustment accepts 0–200 years. The simpler **Age eligibility** tool remains at `#/age-cutoff`.
- **Marks or percentage:** enter one or both minimums. Total marks must be positive if supplied and are required for a percentage check. Enter a known percentage as marks out of 100. Category reductions subtract marks or percentage **points** from the corresponding minimum; 60% less 5 points is 55%. A blank adjustment means zero. Each adjusted minimum is inclusive.
- **Dates:** add a rule for each event and supply an earliest date, latest date or both. Dates are inclusive Gregorian calendar days, with no time-zone or time-of-day conversion. Event names are optional and appear as plain text.

Marks and percentages accept non-negative decimal values with at most 12 whole digits and six decimal places. Percentages, including the attendance target, are in the range 0–100. The tools compare exact scaled integers and round displayed rates to two decimals, marking approximations with `≈`. For example, 2 of 3 displays as 66.67% but falls short of a 66.67% minimum because `2 × 100 < 3 × 66.67`.
