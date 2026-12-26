# Starter recipes

In the Intentions panel, open **Create rule → Starter recipes**. Choose a recipe,
select entities, then choose **Fill rule draft**. The rule starts disabled.
Edit its settings, enable it when ready, then use **Review changes** and
**Apply changes**. Replacing an edited rule draft requires confirmation.

- **Motion lighting** requests that a light turn on while a motion or
  occupancy sensor is on, with a two-minute hold after motion clears.
- **Darkness threshold** requests that a light turn on below a whole-number
  threshold in lux. The sensor must report illuminance in `lx`.
- **TV brightness cap** limits a dimmable light while a TV reports `on`.
  It uses a brightness maximum without requesting that the light turn on.
  The light must advertise a brightness-capable color mode.

Recipes withdraw their requests when the condition and any hold end. Other
rules and target defaults determine what happens next. The existing document
and its comments stay intact when the new rule is appended.

For document YAML or Home Assistant automation migration, open **Import and migration** on the Rules overview.
