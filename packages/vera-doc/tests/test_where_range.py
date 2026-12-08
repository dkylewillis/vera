"""Numeric metadata filters."""

from vera_doc._where import metadata_matches


def test_gte_and_lte_match_numbers_only():
    metadata = {"lot_acres": 3, "city": "Peachtree City"}
    assert metadata_matches(metadata, {"lot_acres": {"gte": 1, "lte": 5}})
    assert not metadata_matches(metadata, {"lot_acres": {"gte": 10}})
    assert not metadata_matches(metadata, {"city": {"gte": 1}})
    assert metadata_matches(metadata, {"city": "Peachtree City"})
    nested = {"document": {"lot_acres": 3}, "sheet": {"scale": "1=20"}}
    assert metadata_matches(nested, {"document.lot_acres": {"gte": 1, "lte": 5}})
    assert metadata_matches(nested, {"sheet.scale": "1=20"})
    assert not metadata_matches(nested, {"document.lot_acres": {"gte": 10}})
    assert metadata_matches(metadata, {"lot_acres": 3})
