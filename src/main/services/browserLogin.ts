// A sign-in the user completes for the agent. The agent names the fields and the button; the user types into the app,
// and what they type goes straight to the page. Nothing here may put a value into a result, an error or a log.
// These scripts run in an isolated world, which the page's scripts, and any the agent injected, cannot reach into.

import type { LoginFieldType } from '@shared/types'

export interface LoginTarget {
  ref?: number
  selector?: string
}

export interface LoginRequest {
  question?: string
  fields: (LoginTarget & { label: string })[]
  /** The sign-in button. Without it the form of the last field is submitted. */
  button?: LoginTarget
}

export interface CaptchaRequest {
  question?: string
  input: LoginTarget
  /** The picture to read: an element, or a rectangle in the latest screenshot's pixels. */
  image: LoginTarget | { x: number; y: number; width: number; height: number }
}

/** Returns where an element is, in the viewport's CSS pixels, scrolling only if part of it is out of view. */
export function elementRectScript(target: LoginTarget): string {
  const selector = target.ref !== undefined ? `[data-gx-ref="${Number(target.ref)}"]` : target.selector ?? ''
  return `(() => {
    let el = null;
    try { el = document.querySelector(${JSON.stringify(selector)}); } catch {}
    if (!el) return null;
    let r = el.getBoundingClientRect();
    // A live picture asks again and again; scrolling a page that already shows the element would make it jump.
    if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      r = el.getBoundingClientRect();
    }
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  })()`
}

export type CropArea = CaptchaRequest['image']

/** A form the agent puts together about a page, in its own words. */
export interface PromptRequest {
  title?: string
  items: (
    | { type: 'text'; text: string }
    | { type: 'image'; label?: string; area: CropArea; live: boolean }
    | { type: 'input'; label: string; target?: LoginTarget }
    | { type: 'button'; label: string; target?: LoginTarget; closes: boolean }
  )[]
}

export function elementTextScript(selector: string): string {
  return `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return String(el?.innerText || el?.value || el?.getAttribute('aria-label') || el?.localName || '').replace(/\\s+/g, ' ').trim().slice(0, 60); })()`
}

export interface LoginPageField {
  selector: string
  type: LoginFieldType
}

/**
 * Turns the agent's refs and selectors into selectors that still match after a reload, and reads each field's real
 * type from the page, so a password is masked whatever the agent called it.
 */
export function describeLoginScript(request: LoginRequest): string {
  return `(() => {
    const request = ${JSON.stringify(request)};
    const find = (target) => {
      try {
        return target.ref !== undefined ? document.querySelector('[data-gx-ref="' + Number(target.ref) + '"]') : target.selector ? document.querySelector(target.selector) : null;
      } catch { return null; }
    };
    const only = (selector, el) => { const all = document.querySelectorAll(selector); return all.length === 1 && all[0] === el; };
    const stable = (el) => {
      const path = [];
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        const id = node.id && '#' + CSS.escape(node.id);
        const name = node.getAttribute('name');
        const named = name && node.localName + '[name="' + CSS.escape(name) + '"]';
        for (const own of [id, named]) {
          const selector = own && [own, ...path].join(' > ');
          if (selector && only(selector, el)) return selector;
        }
        let index = 1;
        for (let before = node.previousElementSibling; before; before = before.previousElementSibling) if (before.localName === node.localName) index++;
        path.unshift(node.localName + ':nth-of-type(' + index + ')');
      }
      const selector = path.join(' > ');
      return only(selector, el) ? selector : null;
    };
    const fields = [];
    for (const [index, target] of request.fields.entries()) {
      const el = find(target);
      if (!el) return { error: 'Field ' + (index + 1) + ' was not found. Take a new snapshot.' };
      if (el.localName !== 'input' || !['text', 'email', 'password', 'tel', 'number'].includes(el.type)) return { error: 'Field ' + (index + 1) + ' is not a text, email, phone, number or password input.' };
      // A GET form would put what the user types into the address, which the agent reads.
      if (el.form && el.form.method === 'get' && el.form.hasAttribute('action')) return { error: 'This form sends its fields in the page address, so it cannot be filled privately.' };
      const selector = stable(el);
      if (!selector) return { error: 'Field ' + (index + 1) + ' cannot be told apart on this page.' };
      fields.push({ selector, type: el.type });
    }
    let button = null;
    if (request.button) {
      const el = find(request.button);
      button = el && stable(el);
      if (!button) return { error: 'The sign-in button was not found. Take a new snapshot.' };
    }
    return { fields, button };
  })()`
}

/** True once every field is on the page with the type the user was asked about. */
export function loginReadyScript(fields: LoginPageField[], button: string | null): string {
  return `(() => ${JSON.stringify(fields)}.every((field) => { const el = document.querySelector(field.selector); return !!el && el.localName === 'input' && el.type === field.type; }) && (${JSON.stringify(button)} === null || !!document.querySelector(${JSON.stringify(button)})))()`
}

const SET_VALUE = `const set = (el, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
};`

export function fillLoginScript(fields: LoginPageField[], values: string[]): string {
  return `(() => { ${SET_VALUE}
    const values = ${JSON.stringify(values)};
    ${JSON.stringify(fields)}.forEach((field, index) => { const el = document.querySelector(field.selector); el.focus(); set(el, values[index]); });
    return true;
  })()`
}

export function submitLoginScript(fields: LoginPageField[], button: string | null): string {
  return `(() => {
    const button = ${JSON.stringify(button)};
    // Deferred, so a navigation it starts does not cut off this script's reply.
    setTimeout(() => {
      if (button) document.querySelector(button)?.click();
      else document.querySelector(${JSON.stringify(fields[fields.length - 1]?.selector ?? '')})?.form?.requestSubmit();
    }, 0);
    return true;
  })()`
}

/** Empties what was filled, and every password field, so nothing typed is left to read. */
export function clearLoginScript(fields: LoginPageField[]): string {
  return `(() => { ${SET_VALUE}
    const filled = ${JSON.stringify(fields.map((field) => field.selector))}.map((selector) => document.querySelector(selector));
    for (const el of [...filled, ...document.querySelectorAll('input[type=password]')]) if (el && el.localName === 'input' && el.value) set(el, '');
    return true;
  })()`
}
