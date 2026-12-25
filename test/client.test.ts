import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { initNewsletterSignup } from '../src/lib/client.ts';

const INVALID = 'Enter a valid email address.';
const FAILED = 'Something went wrong.';

class FakeElement extends EventTarget {
  textContent = '';
  value = '';
  hidden = false;
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  classes = new Set<string>();
  focus = mock.fn();
  classList = {
    toggle: (name: string, on: boolean) => (on ? this.classes.add(name) : this.classes.delete(name)),
    remove: (name: string) => this.classes.delete(name),
  };
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  checkValidity() {
    return /^\S+@\S+$/.test(this.value);
  }
}

function setup() {
  const form = new FakeElement();
  form.dataset = { invalidEmailMessage: INVALID, errorMessage: FAILED };
  const input = new FakeElement();
  const status = new FakeElement();
  const button = new FakeElement();
  const confirmation = new FakeElement();
  confirmation.classes.add('hidden');
  const heading = new FakeElement();
  const confirmedEmail = new FakeElement();
  const elements: Record<string, FakeElement> = {
    form,
    'input[type="email"]': input,
    '[role="status"]': status,
    'button[type="submit"]': button,
    '[data-confirmation]': confirmation,
    '[data-confirmation-heading]': heading,
    '[data-confirmation-email]': confirmedEmail,
  };
  const root = { querySelector: (selector: string) => elements[selector] ?? null };
  initNewsletterSignup(root as unknown as HTMLElement, { endpoint: '/subscribe' });

  return {
    form,
    input,
    status,
    button,
    confirmation,
    heading,
    confirmedEmail,
    type(value: string) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    },
    async submit() {
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

function stubFetch(respond: () => Promise<Response>) {
  return mock.method(globalThis, 'fetch', respond);
}

function assertError(status: FakeElement, message: string) {
  assert.equal(status.textContent, message);
  assert.ok(status.classes.has('text-error'));
}

function assertCleared({ status, input }: ReturnType<typeof setup>) {
  assert.equal(status.textContent, '');
  assert.ok(!status.classes.has('text-error'));
  assert.equal(input.attributes.get('aria-invalid'), 'false');
}

describe('initNewsletterSignup', () => {
  afterEach(() => mock.restoreAll());

  it('clears the invalid-address error when the address is edited', async () => {
    const fetchMock = stubFetch(async () => Response.json({ ok: true }));
    const page = setup();
    page.type('reader');
    await page.submit();
    assertError(page.status, INVALID);
    assert.equal(page.input.attributes.get('aria-invalid'), 'true');

    page.type('reader@example.com');
    assertCleared(page);
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  it('clears an address the server rejected when it is edited', async () => {
    stubFetch(async () => Response.json({ ok: false, error: 'invalid_email' }, { status: 400 }));
    const page = setup();
    page.type('reader@example');
    await page.submit();
    assertError(page.status, INVALID);
    assert.equal(page.input.attributes.get('aria-invalid'), 'true');

    page.type('reader@example.com');
    assertCleared(page);
  });

  for (const [name, respond] of [
    ['server', async () => Response.json({ ok: false, error: 'subscription_failed' }, { status: 502 })],
    ['network', async () => Promise.reject(new TypeError('Failed to fetch'))],
  ] as const) {
    it(`shows a ${name} error without blaming the address, and clears it on edit`, async () => {
      stubFetch(respond);
      const page = setup();
      page.type('reader@example.com');
      await page.submit();
      assertError(page.status, FAILED);
      assert.equal(page.input.attributes.get('aria-invalid'), 'false');

      page.type('reader@example.org');
      assertCleared(page);
    });
  }

  it('stays busy when the address is edited during the request, then confirms the submitted one', async () => {
    let respond = (_: Response) => {};
    const fetchMock = stubFetch(() => new Promise((resolve) => (respond = resolve)));
    const page = setup();
    page.type('reader@example.com');
    await page.submit();
    page.type('reader@example.org');
    await page.submit();
    assert.equal(page.button.attributes.get('aria-busy'), 'true');
    assert.equal(fetchMock.mock.callCount(), 1);

    respond(Response.json({ ok: true }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(!page.button.attributes.has('aria-busy'));
    assert.equal(page.form.hidden, true);
    assert.ok(!page.confirmation.classes.has('hidden'));
    assert.equal(page.confirmedEmail.textContent, 'reader@example.com');
    assert.equal(page.heading.focus.mock.callCount(), 1);
  });
});
