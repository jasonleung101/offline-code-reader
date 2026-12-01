export function buildEventBookmarklet(messages) {
  return 'javascript:' + encodeURIComponent(
    `void (${fillEventRegistration.toString()})(${JSON.stringify(messages)})`
  );
}

// The saved bookmark runs this function in the registration page, without app imports.
async function fillEventRegistration(messages) {
  const limit = 10;
  const isRegistrationPage =
    location.origin === 'https://ticket.fortunemeets.app' &&
    /^\/(equal-love|nearly-equal-joy)\/[\w-]+\/?$/.test(location.pathname) &&
    /^#\/registration\/?$/.test(location.hash) &&
    document.body?.innerText.includes('シリアルナンバー登録');
  if (!isRegistrationPage) {
    alert(messages.page);
    return;
  }

  const pasted = prompt(messages.paste);
  if (pasted === null) return;
  const serials = [...new Set(pasted.trim().split(/[\s,]+/).filter(Boolean))];
  if (!serials.length || serials.length > limit || serials.some((code) => !/^[a-z0-9]{16}$/i.test(code))) {
    alert(messages.format);
    return;
  }

  const visible = (element) =>
    element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
  const serialFields = () => [...document.querySelectorAll('input')].filter((field) =>
    ['text', 'tel'].includes(field.type) && visible(field) && !field.matches(':disabled') &&
    !field.readOnly && !/password|username|email|one-time-code/i.test(field.autocomplete) &&
    (field.maxLength === 16 || (
      (field.maxLength < 0 || field.maxLength >= 16) &&
      /serial|シリアル/i.test([field.name, field.id, field.placeholder, field.getAttribute('aria-label')].join(' '))
    ))
  );
  const addButton = () => [...document.querySelectorAll('button, a, [role="button"], input[type="button"]')]
    .find((button) => visible(button) && !button.matches(':disabled') &&
      button.getAttribute('aria-disabled') !== 'true' &&
      (button.textContent || button.value || '').includes('入力枠を追加'));

  const checkEmptyForm = (fields) => {
    if (fields.length < 3 || fields.length > limit || (fields.length < limit && !addButton())) {
      throw new Error(messages.fields);
    }
    if (fields.some((field) => field.value !== '')) throw new Error(messages.occupied);
  };
  const pause = () => new Promise((resolve) => setTimeout(resolve, 100));

  try {
    let fields = serialFields();
    checkEmptyForm(fields);
    if (!confirm(messages.confirm.replace('{count}', serials.length))) return;

    while (fields.length < serials.length) {
      const count = fields.length;
      const add = addButton();
      if (!add) throw new Error(messages.fields);
      add.click();
      for (let attempt = 0; attempt < 20 && fields.length === count; attempt++) {
        await pause();
        fields = serialFields();
      }
      if (fields.length !== count + 1) throw new Error(messages.fields);
      checkEmptyForm(fields);
    }

    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const [index, code] of serials.entries()) {
      const current = serialFields();
      if (current.length !== fields.length || current[index].value !== '' ||
          serials.slice(0, index).some((previous, i) => current[i].value !== previous)) {
        throw new Error(messages.verify);
      }
      setValue.call(current[index], code);
      current[index].dispatchEvent(new Event('input', { bubbles: true }));
      current[index].dispatchEvent(new Event('change', { bubbles: true }));
    }
    await pause();
    const filled = serialFields();
    if (serials.some((code, index) => filled[index]?.value !== code)) throw new Error(messages.verify);
    alert(messages.done.replace('{count}', serials.length));
  } catch (error) {
    alert(error.message);
  }
}
