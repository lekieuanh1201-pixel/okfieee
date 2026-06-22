const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const DEFAULT_URL = process.argv[2] || process.env.URL || 'https://www.sc887.com/';
const PREFERRED_BROWSER = (process.env.BROWSER || 'edge').toLowerCase();
const DATA_FILE = process.env.DATA_FILE || 'ten.txt';
const CAPTCHA_WAIT_MS = Number(process.env.CAPTCHA_WAIT_MS || 300000);

const BROWSER_PATHS = {
  edge: [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ],
  chrome: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  ]
};

function normalizeUrl(input) {
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(input)) {
    return input;
  }
  return `https://${input}`;
}

function findExecutablePath(browserName) {
  const candidates = BROWSER_PATHS[browserName] || [];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u0111\u0110]/g, 'd')
    .toLowerCase()
    .trim();
}

function resolveDataFile(filePath) {
  return path.isAbsolute(filePath) ? filePath : path.join(__dirname, filePath);
}

function readAccountData(filePath = DATA_FILE) {
  const resolvedPath = resolveDataFile(filePath);
  const content = fs.readFileSync(resolvedPath, 'utf8');
  const line = content
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find(Boolean);

  if (!line) {
    throw new Error(`File du lieu dang rong: ${resolvedPath}`);
  }

  const [username, password, phone, fullName] = line.split('|').map((item) => item.trim());
  if (!username || !password || !phone || !fullName) {
    throw new Error('Dinh dang ten.txt phai la: tai_khoan|mat_khau|so_dien_thoai|ho_ten');
  }

  return { username, password, phone, fullName, source: resolvedPath };
}

async function isVisible(locator) {
  try {
    return await locator.isVisible({ timeout: 300 });
  } catch {
    return false;
  }
}

async function fillVisibleInput(page, fieldName, value, matcher) {
  const inputs = page.locator('input');
  const inputCount = await inputs.count();

  for (let index = 0; index < inputCount; index += 1) {
    const input = inputs.nth(index);
    if (!(await isVisible(input))) {
      continue;
    }

    const attributes = await input.evaluate((element) => ({
      placeholder: element.getAttribute('placeholder'),
      ariaLabel: element.getAttribute('aria-label'),
      name: element.getAttribute('name'),
      id: element.getAttribute('id'),
      type: element.getAttribute('type')
    }));

    const haystack = normalizeText(Object.values(attributes).filter(Boolean).join(' '));
    if (!matcher(haystack, attributes)) {
      continue;
    }

    await input.fill(value);
    console.log(`Da dien ${fieldName}.`);
    return true;
  }

  console.warn(`Khong tim thay o nhap ${fieldName}.`);
  return false;
}

async function countVisibleFormInputs(page) {
  return page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('input'));
    return inputs.filter((element) => {
      const type = (element.getAttribute('type') || 'text').toLowerCase();
      if (['checkbox', 'radio', 'hidden', 'submit', 'button'].includes(type)) {
        return false;
      }

      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
    }).length;
  });
}

async function waitForVisibleFormInput(page, timeout = 15000) {
  await page.waitForFunction(() => {
    const inputs = Array.from(document.querySelectorAll('input'));
    return inputs.some((element) => {
      const type = (element.getAttribute('type') || 'text').toLowerCase();
      if (['checkbox', 'radio', 'hidden', 'submit', 'button'].includes(type)) {
        return false;
      }

      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
    });
  }, null, { timeout });
}

async function openRegistrationForm(page) {
  const clickedTab = await page.evaluate(() => {
    function normalizeButtonText(value) {
      return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[\u0111\u0110]/g, 'd')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
    }

    function isElementVisible(element) {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
    }

    const candidates = Array.from(document.querySelectorAll('button, [role="button"], a, div, span'))
      .filter(isElementVisible)
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          element,
          text: normalizeButtonText(element.innerText || element.textContent),
          area: rect.width * rect.height
        };
      })
      .filter(({ text }) => text === 'dang ky' || (text.includes('dang ky') && !text.includes('rang buoc')))
      .sort((first, second) => first.area - second.area);

    const target = candidates[0];
    if (!target) {
      return null;
    }

    target.element.scrollIntoView({ block: 'center', inline: 'center' });
    target.element.click();
    return target.text;
  });

  if (!clickedTab) {
    throw new Error('Khong tim thay tab/nut Dang Ky de mo form.');
  }

  console.log(`Da mo form Dang Ky (${clickedTab}).`);
}

async function fillRegistrationForm(page, accountData) {
  try {
    await waitForVisibleFormInput(page, 8000);
  } catch {
    console.log('Chua thay form dang ky, thu bam tab Dang Ky.');
    await openRegistrationForm(page);
    await waitForVisibleFormInput(page, 15000);
  }

  const filled = {
    username: await fillVisibleInput(
      page,
      'tai khoan',
      accountData.username,
      (text) => text.includes('ten tai khoan') || text.includes('username') || text.includes('account')
    ),
    password: await fillVisibleInput(
      page,
      'mat khau',
      accountData.password,
      (text, attributes) => text.includes('mat khau') || attributes.type === 'password'
    ),
    phone: await fillVisibleInput(
      page,
      'so dien thoai',
      accountData.phone,
      (text) => text.includes('nhap sdt') || text.includes('phone') || text.includes('mobile')
    ),
    fullName: await fillVisibleInput(
      page,
      'ho ten',
      accountData.fullName,
      (text) => text.includes('ho va ten') || text.includes('ten that') || text.includes('real name')
    )
  };

  const missingFields = Object.entries(filled)
    .filter(([, isFilled]) => !isFilled)
    .map(([fieldName]) => fieldName);

  if (missingFields.length > 0) {
    console.warn(`Can kiem tra lai, chua dien duoc: ${missingFields.join(', ')}`);
    return false;
  }

  return true;
}

async function clickRegisterButton(page) {
  const buttonTarget = await page.evaluate(() => {
    function normalizeButtonText(value) {
      return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[\u0111\u0110]/g, 'd')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
    }

    function isElementVisible(element) {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
    }

    function isRegisterText(text) {
      if (!text.includes('dang ky')) {
        return false;
      }

      return (
        !text.includes('rang buoc') &&
        !text.includes('thoa thuan') &&
        !text.includes('nguoi dung')
      );
    }

    function findButtonLikeAncestor(element, filledInputBottom) {
      let current = element;
      let best = element;

      for (let depth = 0; depth < 8 && current; depth += 1) {
        if (!isElementVisible(current)) {
          current = current.parentElement;
          continue;
        }

        const rect = current.getBoundingClientRect();
        const text = normalizeButtonText(current.innerText || current.textContent);

        if (
          rect.top >= filledInputBottom &&
          rect.width >= 120 &&
          rect.height >= 28 &&
          isRegisterText(text)
        ) {
          best = current;
        }

        current = current.parentElement;
      }

      return best;
    }

    const filledInputBottom = Math.max(
      0,
      ...Array.from(document.querySelectorAll('input'))
        .filter((element) => {
          const type = (element.getAttribute('type') || 'text').toLowerCase();
          return !['checkbox', 'radio', 'hidden', 'submit', 'button'].includes(type) && isElementVisible(element);
        })
        .map((element) => element.getBoundingClientRect().bottom)
    );

    const rawTargets = Array.from(document.querySelectorAll('button, [role="button"], a, div, span'))
      .filter(isElementVisible)
      .filter((element) => {
        const text = normalizeButtonText(element.innerText || element.textContent);
        const rect = element.getBoundingClientRect();
        return rect.top >= filledInputBottom && isRegisterText(text);
      })
      .map((element) => findButtonLikeAncestor(element, filledInputBottom));

    const uniqueTargets = Array.from(new Set(rawTargets));
    const candidates = uniqueTargets
      .filter(isElementVisible)
      .map((element) => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        const text = normalizeButtonText(element.innerText || element.textContent);
        const hasOrangeBackground = /rgb\((24[0-9]|25[0-5]),\s*(8[0-9]|9[0-9]|10[0-9]|11[0-9]),\s*([0-9]|[1-6][0-9])\)/.test(style.backgroundColor);
        const score =
          rect.width * rect.height +
          (rect.width >= 180 ? 1000000 : 0) +
          (rect.height >= 35 ? 100000 : 0) +
          (hasOrangeBackground ? 10000000 : 0);

        return { element, text, rect, score };
      })
      .sort((first, second) => second.score - first.score);

    const target = candidates[0];
    if (!target) {
      return null;
    }

    target.element.scrollIntoView({ block: 'center', inline: 'center' });
    const rect = target.element.getBoundingClientRect();

    return {
      tagName: target.element.tagName,
      text: target.text,
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      width: rect.width,
      height: rect.height
    };
  });

  if (!buttonTarget) {
    throw new Error('Khong tim thay nut Dang Ky de bam.');
  }

  await page.mouse.click(buttonTarget.x, buttonTarget.y);
  await page.waitForTimeout(1000);

  console.log(
    `Da bam nut Dang Ky (${buttonTarget.tagName}: ${buttonTarget.text}, ${Math.round(buttonTarget.width)}x${Math.round(buttonTarget.height)}).`
  );
}

async function hasVisibleCaptcha(page) {
  return page.evaluate(() => {
    function isElementVisible(element) {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
    }

    const captchaFrames = Array.from(document.querySelectorAll('iframe')).filter((frame) => {
      const src = frame.getAttribute('src') || '';
      return /captcha|gtimg|tcaptcha|qcloud/i.test(src) && isElementVisible(frame);
    });

    if (captchaFrames.length > 0) {
      return true;
    }

    return Array.from(document.querySelectorAll('[class], [id], canvas')).some((element) => {
      const marker = `${element.id || ''} ${element.className || ''}`;
      return /captcha|tcaptcha|verify|slider/i.test(marker) && isElementVisible(element);
    });
  });
}

async function waitForManualCaptcha(page) {
  await page.waitForTimeout(1500);

  if (!(await hasVisibleCaptcha(page))) {
    return;
  }

  console.log(`Phat hien captcha. Hay giai captcha tren trinh duyet, script se cho toi da ${Math.round(CAPTCHA_WAIT_MS / 1000)} giay.`);

  try {
    await page.waitForFunction(() => {
      function isElementVisible(element) {
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
      }

      const visibleCaptchaFrame = Array.from(document.querySelectorAll('iframe')).some((frame) => {
        const src = frame.getAttribute('src') || '';
        return /captcha|gtimg|tcaptcha|qcloud/i.test(src) && isElementVisible(frame);
      });

      if (visibleCaptchaFrame) {
        return false;
      }

      return !Array.from(document.querySelectorAll('[class], [id], canvas')).some((element) => {
        const marker = `${element.id || ''} ${element.className || ''}`;
        return /captcha|tcaptcha|verify|slider/i.test(marker) && isElementVisible(element);
      });
    }, null, { timeout: CAPTCHA_WAIT_MS });

    console.log('Captcha da bien mat, co the trang da nhan xac minh.');
  } catch {
    console.warn('Het thoi gian cho captcha. Trinh duyet van duoc giu mo de ban xu ly tiep.');
  }
}

async function closePopupIfVisible(page) {
  await page.waitForTimeout(2000);

  if ((await countVisibleFormInputs(page)) >= 3) {
    console.log('Da thay form Dang Ky, khong dong popup.');
    return false;
  }

  const multiplicationSign = String.fromCharCode(215);
  const closeSelectors = [
    '[aria-label="Close"]',
    '[aria-label="close"]',
    '[aria-label="Dong"]',
    '[aria-label="dong"]',
    '[class*="close" i]',
    '[class*="Close" i]',
    `button:has-text("${multiplicationSign}")`,
    'button:has-text("X")',
    `text="${multiplicationSign}"`
  ];

  for (const selector of closeSelectors) {
    try {
      const closeButton = page.locator(selector).last();
      if (await closeButton.isVisible({ timeout: 800 })) {
        const isInsideRegistrationForm = await closeButton.evaluate((element) => {
          let current = element;
          for (let depth = 0; depth < 8 && current; depth += 1) {
            if (current.querySelectorAll('input').length >= 3) {
              return true;
            }
            current = current.parentElement;
          }
          return false;
        });

        if (isInsideRegistrationForm) {
          continue;
        }

        await closeButton.click({ timeout: 3000 });
        console.log('Da bam nut X dong popup.');
        return true;
      }
    } catch {
      // Continue with the next selector because popup markup can change.
    }
  }

  const viewport = page.viewportSize() || await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }));

  await page.mouse.click(viewport.width / 2, viewport.height * 0.82);
  console.log('Da bam vi tri nut X theo toa do du phong.');
  return true;
}

async function main() {
  const accountData = readAccountData();
  const executablePath =
    findExecutablePath(PREFERRED_BROWSER) ||
    findExecutablePath('edge') ||
    findExecutablePath('chrome');

  if (!executablePath) {
    console.error('Khong tim thay Edge/Chrome tren may nay.');
    console.error('Hay cai dat trinh duyet hoac dat bien moi truong BROWSER_PATH.');
    process.exit(1);
  }

  const browser = await chromium.launch({
    headless: false,
    executablePath,
    args: ['--start-maximized']
  });

  const context = await browser.newContext({
    viewport: null,
    ignoreHTTPSErrors: true
  });

  const page = await context.newPage();
  const targetUrl = normalizeUrl(DEFAULT_URL);

  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  await closePopupIfVisible(page);
  const formIsFilled = await fillRegistrationForm(page, accountData);
  if (formIsFilled) {
    await clickRegisterButton(page);
    await waitForManualCaptcha(page);
  }

  console.log(`Da mo trinh duyet: ${executablePath}`);
  console.log(`Da mo link: ${targetUrl}`);
  console.log(`Da doc du lieu tu: ${accountData.source}`);
  console.log('Nhan Ctrl+C de dong trinh duyet.');

  process.on('SIGINT', async () => {
    try {
      await browser.close();
    } finally {
      process.exit(0);
    }
  });

  await new Promise(() => {});
}

main().catch((error) => {
  console.error('Co loi khi mo trinh duyet:', error);
  process.exit(1);
});
