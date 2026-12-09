// A switch: a label with a slider, for anything that is on or off. Pages that use
// it define element(), as goals.js and routine.js do.
// A switch: a label with a slider, for anything that is on or off.
function switchBox(text, checked, change, { small = true, ...props } = {}) {
  const input = element("input", { type: "checkbox", role: "switch", checked: !!checked, ...props });
  input.onchange = () => change(input.checked, input);
  return element("label", { className: small ? "switch small" : "switch" }, element("span", { textContent: text }), input);
}
