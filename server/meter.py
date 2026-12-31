"""UTC calendar month estimates. No account, payment or quota enforcement."""
import json
from pathlib import Path

UNITS = {"bytes": 2**30, "requests": 10000, "crashes": 1000, "builds": 1}


def load(path=None):
    def unique(pairs):
        if len(dict(pairs)) != len(pairs):
            raise ValueError("Duplicate pricing field.")
        return dict(pairs)

    path = path or Path(__file__).with_name("pricing.json")
    try:
        with path.open("rb") as source:
            content = source.read(16385)
        if len(content) > 16384:
            raise ValueError("Pricing file exceeds 16 KiB.")
        rates = json.loads(content.decode("utf-8"), object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise ValueError("Expected a pricing JSON file up to 16 KiB with unique keys.") from None
    if not isinstance(rates, dict) or rates.keys() != UNITS.keys():
        raise ValueError("Set pricing for bytes, requests, crashes and builds.")
    for rate in rates.values():
        if not (isinstance(rate, dict) and rate.keys() == {"included", "cents"}
                and type(rate["included"]) is int and 0 <= rate["included"] < 2**53
                and type(rate["cents"]) is int and 0 <= rate["cents"] <= 1000000):
            raise ValueError("Use nonnegative whole units and rates up to 1000000 cents.")
    return rates


def record(db, day, **counts):
    # Run inside the transaction that accepts the report, transfer or build.
    db.executemany("""INSERT INTO usage(month,metric,amount) VALUES(?,?,?)
                      ON CONFLICT(month,metric) DO UPDATE SET amount=amount+excluded.amount""",
                   [(day[:7], key, value) for key, value in counts.items()])


def preview(db, month, rates):
    counts = dict(db.execute("SELECT metric,amount FROM usage WHERE month=?", (month,)))
    items = []
    for metric, unit in UNITS.items():
        rate = rates[metric]
        used = counts.get(metric, 0)
        over = max(0, used - rate["included"])
        estimate = (over * rate["cents"] + unit // 2) // unit
        items.append(dict(metric=metric, used=used, over=over, unit=unit,
                          estimateCents=estimate, **rate))
    return dict(month=month, currency="USD", previewOnly=True, items=items,
                estimateCents=sum(item["estimateCents"] for item in items))
