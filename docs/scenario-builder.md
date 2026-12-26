# What-if scenarios

In the Rule editor, open **Simulation and history** and use **What-if simulation** to evaluate the current draft. The simulation uses an in-memory adapter and does not apply services to Home Assistant.

- Add condition inputs to a step using an entity ID and field. The default field is `state`. Use **Value is JSON** for typed inputs such as a numeric state, a boolean, or an array.
- Advance the simulated clock in milliseconds or set local time. Each step applies its inputs before evaluation, and state carries forward.
- Add a Target state to model what the adapter observes. **Simulate manual control** gives that observation a synthetic user context. To observe an override, start with a step that applies the Rule, then provide the manual change in a later step. The simulator applies its normal reconciliation policy.
- Supply selector memberships for selector-backed Rules. Match each selector's filters exactly. Leave Target IDs blank to model an empty membership.

Open a result step to compare its desired Target values with the previous step, see supplied observations and manual overrides, and inspect service failures. Desired values describe what the Rules request. Observed states come from scenario inputs.

**Advanced JSON** accepts a timeline array or a request object with `timeline` and options such as `selectors`, `semantic_metadata`, or `reconciliation`. It keeps a separate draft from the visual inputs. See the [Simulation API](api.md#simulate) for the schema.
