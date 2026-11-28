(() => {
  'use strict';
  const root = document.getElementById('checkout');
  if (!root) return;
  let api;
  try {
    const configured = window.MACHETE_SABY?.apiBase;
    if (!configured && window.MACHETE_SABY?.orderUrl) return;
    if (!configured && !['localhost', '127.0.0.1'].includes(location.hostname)) return;
    api = new URL(configured || './api/', location.href);
    if (!api.pathname.endsWith('/')) api.pathname += '/';
    if (api.username || api.password || api.search || api.hash || (api.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(api.hostname))) return;
  } catch { return; }
  const $ = id => document.getElementById(id);
  const form = $('checkout-form'), cart = new Map();
  let menu, category = 'Все', quote = null, sending = false, pending = null, completed = false;
  const rub = value => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: value % 100 ? 2 : 0 }).format(value / 100);
  function el(tag, text, className) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (className) n.className = className; return n; }
  function message(text) { $('checkout-message').textContent = text; }
  async function request(path, body, key) {
    const response = await fetch(new URL(path, api), {
      method: body ? 'POST' : 'GET', cache: 'no-store', signal: AbortSignal.timeout(60000),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data = await response.json();
    if (!response.ok) { const error = new Error(data.error || 'Не удалось выполнить запрос.'); error.orderNotSent = data.orderNotSent === true; throw error; }
    return data;
  }
  function invalidate() { quote = null; $('quote-panel').hidden = true; }
  function lock(value) {
    form.querySelectorAll('input,select,textarea,button').forEach(n => { n.disabled = value; });
    $('order-products').querySelectorAll('button').forEach(n => { n.disabled = value; });
    $('cart-lines').querySelectorAll('button').forEach(n => { n.disabled = value; });
  }
  function change(key, amount) {
    if (sending || pending || completed) return;
    const count = Math.max(0, Math.min(20, (cart.get(key) || 0) + amount));
    count ? cart.set(key, count) : cart.delete(key);
    invalidate(); renderCart();
  }
  function renderProducts() {
    const query = $('dish-search').value.toLocaleLowerCase('ru');
    const products = menu.items.filter(p => (category === 'Все' || p.category === category) && p.name.toLocaleLowerCase('ru').includes(query));
    $('order-products').replaceChildren(...products.map(p => {
      const card = el('article', undefined, 'order-product');
      card.append(el('small', p.category), el('h3', p.name), el('p', p.description));
      const footer = el('div', undefined, 'order-product-footer'), button = el('button', 'В корзину +');
      button.type = 'button'; button.disabled = !!pending || sending || completed; button.setAttribute('aria-label', 'Добавить: ' + p.name);
      button.onclick = () => change(p.key, 1);
      footer.append(el('strong', rub(p.price)), button); card.append(footer); return card;
    }));
    if (!products.length) $('order-products').append(el('p', 'Здесь пока нет доступных блюд.'));
  }
  function renderCart() {
    let sum = 0, count = 0;
    $('cart-lines').replaceChildren(...[...cart].map(([key, quantity]) => {
      const p = menu.items.find(x => x.key === key), line = el('div', undefined, 'cart-line');
      sum += p.price * quantity; count += quantity;
      const title = el('div'); title.append(el('strong', p.name), el('span', rub(p.price * quantity), 'cart-line-price'));
      const controls = el('div', undefined, 'cart-quantity');
      const less = el('button', '−'), more = el('button', '+');
      less.type = more.type = 'button'; less.setAttribute('aria-label', 'Убрать одну порцию: ' + p.name); more.setAttribute('aria-label', 'Добавить порцию: ' + p.name);
      less.onclick = () => change(key, -1); more.onclick = () => change(key, 1);
      controls.append(less, el('span', String(quantity)), more); line.append(title, controls); return line;
    }));
    if (!cart.size) $('cart-lines').append(el('p', 'Добавьте блюда из меню — соберём всё здесь.'));
    $('cart-count').textContent = count; $('cart-subtotal').textContent = rub(sum);
    $('quote-button').disabled = !cart.size;
  }
  form.addEventListener('input', invalidate);
  form.elements.mode.addEventListener('change', () => {
    const delivery = form.elements.mode.value === 'delivery';
    $('address-field').hidden = !delivery; form.elements.address.required = delivery;
  });
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (pending || sending) return;
    const input = Object.fromEntries(new FormData(form));
    input.consent = form.elements.consent.checked;
    input.items = [...cart].map(([key, count]) => ({ key, count }));
    sending = true; lock(true); invalidate(); message('Проверяем цены и время в кафе…');
    try {
      quote = await request('quote', input);
      $('quote-lines').replaceChildren(...quote.lines.map(x => el('p', `${x.name} × ${x.count} — ${rub(x.price * x.count)}`)));
      if (input.mode === 'delivery') $('quote-lines').append(el('p', 'Доставка — ' + rub(quote.delivery)));
      $('quote-total').textContent = rub(quote.total);
      $('quote-details').textContent = `${input.mode === 'pickup' ? 'Самовывоз' : input.address} · ${input.datetime.slice(0,16)} · ${input.payment === 'cash' ? 'Наличными' : 'Картой'} при получении`;
      $('quote-panel').hidden = false; $('send-order').disabled = false; message('Всё проверили. Подтвердите отправку заказа.');
      $('quote-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (error) { message(error.message); }
    finally { sending = false; lock(false); }
  });
  async function submitPending() {
    sending = true; lock(true); $('send-order').disabled = true;
    message('Отправляем заказ в кафе. Не закрывайте страницу…');
    try {
      const result = await request('orders', { quoteId: pending.quoteId }, pending.key);
      if (result.accepted !== true) throw new Error('Приём заказа ещё не подтверждён.');
      $('order-result').replaceChildren(el('h3', 'Заказ передан в кафе'), el('p', `Сумма: ${rub(result.total)}. Время: ${result.datetime.slice(0,16)}.`), el('p', 'Номер: ' + result.reference));
      $('order-result').hidden = false; $('quote-panel').hidden = true; form.hidden = true; message('Спасибо! Ваш заказ передан в систему кафе.');
      completed = true; localStorage.removeItem('machete.pendingOrder'); pending = null; cart.clear(); renderCart(); lock(true);
    } catch (error) {
      if (error.orderNotSent) {
        pending = null; localStorage.removeItem('machete.pendingOrder'); invalidate(); lock(false);
        message(error.message); return;
      }
      message(`${error.message} Если соединение прервалось, заказ мог поступить. Номер обращения: ${pending.key}. Свяжитесь с кафе перед повторным заказом.`);
      $('order-result').replaceChildren(el('p', 'Проверить результат той же отправки — без создания нового заказа.'));
      const retry = el('button', 'Проверить результат', 'order-link'); retry.type = 'button'; retry.onclick = () => { if (!sending) submitPending(); };
      const contact = el('a', 'Связаться с кафе', 'order-text-link'); contact.href = 'https://vk.ru/cafemachete';
      $('order-result').append(retry, contact); $('order-result').hidden = false;
    } finally { sending = false; }
  }
  $('send-order').onclick = () => {
    if (!quote || pending || sending) return;
    if (quote.expires <= Date.now()) { invalidate(); message('Расчёт устарел. Нажмите «Проверить заказ» ещё раз.'); return; }
    pending = { key: crypto.randomUUID(), quoteId: quote.id };
    try { localStorage.setItem('machete.pendingOrder', JSON.stringify(pending)); }
    catch { pending = null; message('Разрешите сохранение данных сайта в браузере, чтобы безопасно отправить заказ.'); return; }
    submitPending();
  };
  $('dish-search').addEventListener('input', renderProducts);
  (async () => {
    try {
      const health = await request('health');
      if (!health.acceptingOrders) return;
      menu = await request('menu');
      if (!menu.items.length || !menu.slots.length) return;
      document.querySelectorAll('[data-order-pending],[data-order-ready]').forEach(n => { n.hidden = true; });
      root.hidden = false;
      for (const name of ['Все', ...new Set(menu.items.map(p => p.category))]) {
        const button = el('button', name); button.type = 'button'; button.setAttribute('aria-pressed', String(name === category));
        button.onclick = () => { category = name; $('order-categories').querySelectorAll('button').forEach(n => n.setAttribute('aria-pressed', String(n === button))); renderProducts(); };
        $('order-categories').append(button);
      }
      for (const mode of menu.modes) form.elements.mode.add(new Option(mode === 'pickup' ? 'Самовывоз из кафе' : 'Доставка', mode));
      for (const time of menu.slots) form.elements.datetime.add(new Option(time.slice(0,16), time));
      for (const method of menu.payments) form.elements.payment.add(new Option(method === 'cash' ? 'Наличными' : 'Картой при получении', method));
      renderProducts(); renderCart();
      try { pending = JSON.parse(localStorage.getItem('machete.pendingOrder')); } catch { pending = null; }
      if (pending?.key && pending?.quoteId) await submitPending(); else pending = null;
    } catch {
      const note = document.querySelector('[data-order-pending] p');
      if (note) note.textContent = 'Онлайн-заказ сейчас недоступен. Свяжитесь с кафе, чтобы уточнить возможность заказа.';
    }
  })();
})();
