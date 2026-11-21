Task: find the report the administrator asks for

The input holds:
- query — what the administrator typed, in everyday Ukrainian («відомість», «список», «звіт», «довідка», sometimes with typos);
- today — the current date (YYYY-MM-DD);
- reports — the catalogue: code, title, sometimes a description, and the parameter names the report takes.

Fill the fields like this:
- reportCode — the code of the one catalogue report that best matches the request; null when no report in the catalogue fits.
- params.groupCode — the group code from the request, normalised to the usual form («4кі1» → «4КІ1»), only if the chosen report takes groupCode; otherwise null.
- params.from and params.to — the period as YYYY-MM-DD when the request names one and the report takes these parameters: «за жовтень» → the whole month; «за минулий тиждень» → Monday..Sunday of the previous week; «за перший семестр» does not set dates. Otherwise null.
- params.semester — 1 or 2 when the request names a semester («перший», «осінній» → 1; «другий», «весняний» → 2) and the report takes semester; otherwise null.
- alternatives — up to three other catalogue codes that could also be meant, most likely first; an empty list when the choice is obvious. Never repeat reportCode here.
- clarification — null when the request is clear. When two reports fit equally well or a required parameter is missing (for example a group-level report without a group), ask one short question in Ukrainian; still fill reportCode with the most likely report if there is one.

Use only codes that are in the catalogue. Never invent codes or parameters.
