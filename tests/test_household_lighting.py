from pathlib import Path

import pytest
import yaml

from tools.household_lighting import CheckInputError, decision, plan, read_json


@pytest.fixture
def spec():
    return read_json(Path(__file__).parents[1] / "examples/household-lighting.json")


async def test_shared_personal_expiry_and_withdrawal(spec):
    draft, review = await plan(spec)
    assert "maple" not in draft and "birch" not in draft
    assert {light for rule in yaml.safe_load(draft)["rules"] for light in rule["intent"]} == {
        "light.den_ceiling",
        "light.den_reading_lamp",
    }
    assert review["zones"]["shared"]["baseline"] == 40
    preview = review["simulation"]
    assert preview["timer active"]["light.den_reading_lamp"]["brightness_pct"] == 55
    assert preview["timer idle"]["light.den_reading_lamp"]["brightness_pct"] == 70
    assert "light.den_reading_lamp" not in preview["timer paused"]
    assert preview["context ended"] == {}
    assert preview["input_boolean.den_guest.state unavailable"] == {}
    spec["now"] = spec["override"]["expires"]
    draft, review = await plan(spec)
    assert "reading_chair-override" not in draft
    assert "light.den_reading_lamp" not in review["simulation"]["timer active"]


async def test_conflicting_sleep_and_guest_abstain_even_on_override(spec):
    spec["context"]["guest"]["active"] = True
    spec["zones"]["reading_chair"]["sleep"] = [0, 40]
    spec["zones"]["reading_chair"]["guest"] = [50, 60]
    draft, review = await plan(spec)
    assert "light.den_reading_lamp" not in draft
    assert review["zones"]["reading_chair"]["baseline"] is None
    assert "do not intersect" in review["zones"]["reading_chair"]["reason"]


async def test_guest_hard_off_without_profile(spec):
    spec["context"]["guest"]["active"] = True
    spec["zones"]["shared"].update(participants=[], bounds=[0, 100], guest=[0, 0])
    _, review = await plan(spec)
    assert review["simulation"]["timer idle"]["light.den_ceiling"] == {"state": "off"}


@pytest.mark.parametrize("kind", ["consent", "unknown", "overlap"])
async def test_invalid_assignments_rejected(spec, kind):
    if kind == "consent":
        spec["profiles"]["maple"]["opt_in"] = False
    elif kind == "unknown":
        spec["zones"]["shared"]["participants"].append("unknown_alias")
    else:
        spec["zones"]["shared"]["lights"] = spec["zones"]["reading_chair"]["lights"]
    with pytest.raises(CheckInputError):
        await plan(spec)


def test_fairness_tie_and_abstention():
    assert decision({"zone": (0, 100)}, [20, 71])[0] == 45
    assert decision({"zone": (0, 100)}, [71, 50, 20])[0] == 46
    assert decision({"zone": (0, 100)}, [])[0] is None
