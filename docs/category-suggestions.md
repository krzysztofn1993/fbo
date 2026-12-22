# Rules and suggestions of categories

The page "Reguły" (`/rules`) lists the classification rules. A rule matches
the description of a transaction ("opis zawiera", "opis jest równy" or a
regular expression) or the exact name of its other party ("kontrahent jest
równy"), and suggests a category, a label in a labeled category and a
reporting class, with a priority and optionally a direction and an account.
"Sprawdź dopasowania" shows what a new rule would match before it is saved.
"Zapamiętaj jako regułę" on an approved transaction fills the form from it.
A rule whose category no longer fits it is marked "Do poprawy". A regular
expression that could run for very long on a long description (repeated
groups with alternatives or quantifiers inside, more than two unbounded
quantifiers) is refused.

A transaction without a category gets one suggestion at a time: from the
rules, else from approved transactions with the same or a similar
description, else, when a model is set up, from the local model. The scheduler
asks the model at its hours, and the app asks it in the background right after
a transaction is added by hand without a category, "Dodaj" on an operation of
a bank, a download with "Pobierz teraz" and a change of the categories. A suggestion is never a part: it changes no total until it is
approved, one at a time in the details of a transaction or many at once from
the list with the filter "Podpowiedź". A rejected suggestion does not come
back. Suggestions are worked out again after a rule is added or deleted,
with "Zastosuj reguły", after a download from a bank and after any change
of a transaction without a category.

"Propozycje z historii" (`/rules/proposals`) lists descriptions approved at
least twice with one category and never with another, which no rule covers
yet. "Utwórz regułę" adds the rule "opis jest równy" for that description and
direction; "Odrzuć" hides the proposal for good.
