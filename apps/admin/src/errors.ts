/**
 * The API explains problems in English; this turns them into Chinese for staff.
 * apps/api/test/messages.test.ts fails when the API gains a message that is missing here.
 * No imports, so that test can load the file on its own.
 */
const EXACT: Record<string, string> = {
  // signing in, accounts
  'Please sign in': '请先登录',
  'Your role does not allow this': '您的角色没有此权限',
  'Cross-site request refused': '请求来源不对，已拒绝。请从后台页面操作。',
  'Too many attempts, please try again later': '尝试次数过多，请稍后再试',
  'Setup is already complete': '已经初始化过了，请直接登录',
  'Wrong email or password': '邮箱或密码不正确',
  'Current password is wrong': '当前密码不正确',
  'Enter the code from your authenticator app': '请输入验证器 App 中的 6 位验证码',
  'The code is wrong or was already used': '验证码不正确或已使用过。请等待下一个验证码，并确认手机时间准确。',
  'The code is wrong; check that the phone shows the right time': '验证码不正确，请确认手机时间准确',
  'The key for two-factor authentication is missing; reset this account on the server': '服务器上的两步验证密钥缺失或已更换，无法核对验证码。请在服务器上用密码重置命令处理此账号，见部署文档。',
  'Two-factor authentication is already on': '两步验证已经开启',
  'Turn it off under "My account"': '请在“我的账号”中关闭自己的两步验证',
  'You cannot change your own role': '不能修改自己的角色',
  'You can only delete your own notes': '只能删除自己写的跟进记录',
  'You cannot delete your own account': '不能删除自己的账号',
  'Account not found': '找不到此账号',
  'This email is already registered': '此邮箱已注册',
  'This site cannot send email; please contact us': '本站未配置邮件，无法发送',
  'This link has expired; request a new one': '链接已过期，请重新申请',
  // not found
  'Category not found': '找不到此分类',
  'Product not found': '找不到此商品',
  'Price list not found': '找不到此价目表',
  'Page not found': '找不到此页面',
  'Post not found': '找不到此新闻',
  'Customer not found': '找不到此客户',
  'Only a declined or expired quotation has a reason for losing it': '只有已拒绝或已过期的报价单可以填写流失原因',
  'The PDF catalog is larger than 10 MB and cannot be attached': 'PDF 目录超过 10 MB，不能作为附件发送',
  'This customer does not want to receive such emails': '该客户已退订跟进邮件',
  'This link is not valid': '链接无效',
  'The token is not valid': '令牌无效',
  'Note not found': '找不到此跟进记录',
  'Email not found': '找不到此邮件',
  'Invoice not found': '找不到此发票',
  'Quotation not found': '找不到此报价单',
  'Payment term not found': '找不到此付款期',
  'Payment not found': '找不到此收款记录',
  'Attachment not found': '找不到此附件',
  'Image not found': '找不到此图片',
  // catalog, prices
  'A category cannot be placed under itself': '分类不能放在自己下面',
  'Nothing to change': '没有要修改的内容',
  'This product is synced from CatalogHound and would come back; hide it instead': '此商品由 CatalogHound 同步，删除后会再次出现；请改为隐藏',
  'There are no public products to print': '没有可打印的公开商品',
  'The variant does not belong to this product': '所选规格不属于此商品',
  'Unknown tier': '没有这个客户等级',
  'each row needs either a price or a discount': '每行要填写价格或折扣',
  'minimum quantities must be different': '各档的起始数量不能相同',
  // quotations
  'Not quoted yet': '还没有报价',
  'Price every line first': '请先为每一行填写单价',
  'Each product may appear only once': '同一商品只能出现一次',
  'Every line needs a unit price before the quotation can be sent': '每一行都有单价后才能发送报价',
  'The validity date is in the past': '有效期不能早于今天',
  'This quotation was changed in another window; reload it first': '此报价单已在其他窗口修改，请刷新页面后再操作',
  'A quotation the customer has seen can only be changed by sending a new version': '客户已看到的报价只能通过发送新版本来修改',
  'A line does not belong to this quotation': '有明细行不属于此报价单，请刷新页面',
  'Only an accepted sample order of this customer can be credited': '只能抵扣同一客户已接受的样品单',
  'The quotation was updated; please review the new version': '报价已更新，请查看新版本',
  'Change a price or quantity, or write a message': '请修改价格或数量，或填写留言',
  'There is no counter-offer to answer': '没有待回复的还价，请刷新页面',
  'The customer sent a new offer in the meantime; reload the page': '客户刚刚又提交了新的还价，请刷新页面',
  'Only an accepted order has a progress': '客户接受报价后才能更新订单进度',
  'This order is already in progress; set it back to "not started" before quoting again': '订单已在进行中。如需重新报价，请先把进度改回“未开始”。',
  'the start date is after the end date': '开始日期晚于结束日期',
  'must start with http:// or https://': '必须以 http:// 或 https:// 开头',
  // amounts
  'Discount, freight, duty and sample credit cannot be negative': '折扣、运费、关税和样品费抵扣不能是负数',
  'Order discount exceeds the subtotal': '整单折扣超过小计金额',
  'The sample credit exceeds the total': '样品费抵扣超过合计金额',
  'Total is too large': '合计金额过大',
  'At least one payment term is required': '至少需要一期付款',
  'Only one payment term can be the remainder': '只能有一期设为尾款',
  'Payment terms do not add up to the invoice total': '各期付款相加不等于发票金额',
  'Every payment term must be greater than zero': '每期付款都要大于零',
  // invoices
  'Invoices can only be issued for an accepted quotation': '客户接受报价后才能开发票',
  'Choose at least one bank account (add them in Settings)': '请至少选择一个收款账户（在“设置”中添加）',
  'The total is zero, so there is nothing to invoice': '合计为零，无需开票',
  'Customs data must cover every line': '每一行都要有报关信息',
  'The invoice is already void': '发票已经作废',
  'The invoice is void': '发票已作废',
  'Payments are recorded on this invoice; remove them before voiding it': '此发票已有收款记录，请先删除收款再作废',
  'The payment term belongs to another invoice': '所选付款期属于另一张发票',
  'The amount must be greater than zero': '金额必须大于零',
  // email, AI, chat, sync
  'Email is not configured: set MAIL_FROM and RESEND_API_KEY or SMTP_URL': '未配置邮件：请设置 MAIL_FROM，以及 RESEND_API_KEY 或 SMTP_URL',
  'No mailbox is configured: set IMAP_URL': '未配置收信邮箱：请设置 IMAP_URL',
  'This email was already imported': '这封邮件已经导入过',
  'This email already became an inquiry': '这封邮件已经转为询价单',
  'This email belongs to a quotation': '这封邮件已归入报价单',
  'AI is not configured: set ANTHROPIC_API_KEY': '未启用 AI：请设置 ANTHROPIC_API_KEY',
  'The AI key was refused; check ANTHROPIC_API_KEY': 'AI 密钥无效，请检查 ANTHROPIC_API_KEY',
  'The AI service is busy or your limit is reached; try again later': 'AI 服务繁忙或已达到用量上限，请稍后再试',
  'The AI service cannot be reached': '无法连接 AI 服务',
  'The AI service failed; please try again': 'AI 服务出错，请重试',
  'ChatHound cannot be reached at this address': '此地址无法连接 ChatHound',
  'ChatHound does not know this channel key': 'ChatHound 没有这个渠道密钥',
  'Set CATALOGHOUND_URL and CATALOGHOUND_TOKEN first': '请先设置 CATALOGHOUND_URL 和 CATALOGHOUND_TOKEN',
  'A sync is already running': '同步正在进行中',
  // files
  'Missing file': '没有收到文件',
  'The file is empty': '文件是空的',
  'File too large': '文件太大',
  'request entity too large': '提交的内容太大',
  'The file is not a readable image': '无法读取此图片',
  'Unsupported image format (use JPEG, PNG, WebP, GIF or AVIF)': '不支持此图片格式，请使用 JPEG、PNG、WebP、GIF 或 AVIF',
  'Attachments must be a PDF, JPEG, PNG or WebP file': '附件只能是 PDF、JPEG、PNG 或 WebP 文件',
  'At most 5000 rows per file': '每个文件最多 5000 行',
  'The column "sku" is required: it identifies the product': '缺少 sku 列，系统靠它识别商品',
  // settings and general
  'The default language must be enabled': '默认语言必须是已启用的语言',
  'A record with the same unique value already exists': '已有相同的记录（例如 SKU、网址别名或邮箱重复）',
  'Internal server error': '服务器出错，请重试；仍有问题时请查看服务器日志',
  'Database is not reachable': '无法连接数据库',
  'Validation failed (numeric string is expected)': '网址不正确',
  // single fields
  'is required': '必须填写',
  'is required in at least one language': '至少填写一种语言',
  'is required for a new product': '新商品必须填写',
  'is too long': '内容太长',
  'is not a calendar date': '不是有效日期',
  'must be a whole number': '必须是整数',
  'must be at least 1': '至少为 1',
  'must be greater than zero': '必须大于零',
  'must be at least 10 characters': '至少 10 个字符',
  'must be a non-negative amount with at most 4 decimals': '必须是不小于 0 的数字，最多 4 位小数，不要带货币符号或千分位',
  'must be a percentage between 0 and 100': '必须是 0 到 100 之间的百分数',
  'must be YYYY-MM-DD': '日期格式应为 YYYY-MM-DD',
  'must be a site path or an http(s) link': '必须是站内路径或 http(s) 链接',
  'must be 0 or at least 30 days': '必须是 0 或至少 30 天',
  'needs the country code, e.g. +86 138 0000 0000': '要带国家代码，例如 +86 138 0000 0000',
  'must look like #0f4c81': '格式应类似 #0f4c81',
  'use lowercase letters, digits, - and _': '只能用小写字母、数字、- 和 _',
  'is the wg_… key of the channel': '应填写渠道的 wg_… 密钥',
  'is not a conversation id': '不是对话编号',
  'is the key of a ChatHound attribute': '应填写 ChatHound 属性的键名',
  'Invalid email address': '邮箱格式不正确',
  'name the variant these cells belong to': '填了规格 SKU、中文名或价格，但没有填规格名称',
  'fill in either unit_price or discount_pct': '单价和折扣要填一个，且只能填一个',
  'at most 20 price breaks per product': '每个商品最多 20 档价格',
};

const STATUS: Record<string, string> = { pending: '待报价', quoted: '已报价', accepted: '已接受', declined: '已拒绝', expired: '已过期' };
const PATTERNS: Array<[RegExp, string | ((...m: string[]) => string)]> = [
  [/^A catalog holds up to (.+) products; choose a category$/, '一本目录册最多 $1 个商品，请选择一个分类'],
  [/^Discounts are taken from the base price, which is in (.+); enter fixed prices for (.+)$/, '折扣按 $1 基准价计算；$2 价目表请填写固定价格'],
  [/^"(.*)" is no longer available$/, '“$1”已下架'],
  [/^Choose an option for "(.*)"$/, '请为“$1”选择规格'],
  [/^Samples of "(.*)" are not offered$/, '“$1”不提供样品'],
  [/^The minimum order for "(.*)" is (.*)$/, '“$1”的起订量是 $2'],
  [/^(.+) is issued for this quotation; void it before quoting again$/, '此报价单已开具 $1，请先作废再重新报价'],
  [/^(.+) is already issued for this quotation; void it first$/, '此报价单已开具 $1，请先作废'],
  [/^Commercial invoice (.+) is based on this one; void it first$/, '商业发票 $1 以此发票为依据，请先作废它'],
  [/^The sample order is in (.+); quote in the same currency to credit it$/, '样品单的币种是 $1，用相同币种报价才能抵扣'],
  [/^At most (.+) can be credited$/, '最多可抵扣 $1'],
  [/^This sample order is already credited on (.+)$/, '此样品单已在 $1 中抵扣'],
  [/^This quotation is (.+) and can no longer be answered$/, (_, s) => `此报价单${STATUS[s!] ?? s}，不能再答复`],
  [/^Enter how much of the payment settles the invoice, in (.+)$/, '请填写这笔收款折合多少 $1 计入发票'],
  [/^Only (.+) is outstanding on "(.*)"; book the rest on another term$/, '“$2”只剩 $1 未付，其余请登记到其他付款期'],
  [/^Line (\d+): a quoted cell is not closed$/, '第 $1 行：引号没有成对'],
  [/^Line (\d+): quantity must be a positive integer$/, '第 $1 行：数量必须是正整数'],
  [/^Line (\d+): discount exceeds the line amount$/, '第 $1 行：折扣超过该行金额'],
  [/^Line (\d+): tax rate cannot be negative$/, '第 $1 行：税率不能是负数'],
  [/^Not a decimal amount: (.*)$/, '“$1”不是有效金额'],
  [/^The column "(.*)" appears twice$/, '“$1”列出现了两次'],
  [/^Unknown columns: (.*)$/, '无法识别的列：$1'],
  [/^Delivery failed: (.*)$/s, '发送失败：$1'],
  [/^The AI gave no usable answer \((.*)\); please try again$/, 'AI 没有给出可用的结果（$1），请重试'],
  [/^The AI model "(.*)" is not available; check AI_MODEL$/, '无法使用 AI 模型“$1”，请检查 AI_MODEL'],
  [/^The AI service refused the request: (.*)$/s, 'AI 服务拒绝了请求：$1'],
  [/^ChatHound does not allow this website; add (.*) to the channel's allowed origins$/, 'ChatHound 不允许本网站，请把 $1 加入渠道的允许来源'],
  [/^This address does not answer like ChatHound \(HTTP (.*)\)$/, '此地址不像是 ChatHound（HTTP $1）'],
  // CSV cells
  [/^(\d+) products share "(.*)"; change that first$/, '有 $1 个商品的 SKU 都是“$2”，请先改成不同的'],
  [/^"(.*)" is already on line (\d+); further lines of a product need a variant$/, '“$1”在第 $2 行已经出现；同一商品的后续行要填写规格'],
  [/^(\d+) categories are called "(.*)"; use the URL name of one$/, '有 $1 个分类都叫“$2”，请改填其中一个的网址别名'],
  [/^"(.*)" is not known; variants of this product come from CatalogHound$/, '没有规格“$1”；这个商品的规格由 CatalogHound 维护'],
  [/^"(.*)" has no variant "(.*)"$/, '“$1”没有规格“$2”'],
  [/^no product has "(.*)"$/, '找不到 SKU 为“$1”的商品'],
  [/^"(.*)" is used more than once$/, '有多个商品或规格使用“$1”'],
  [/^(\d+) appears twice for "(.*)"$/, '“$2”的数量 $1 出现了两次'],
  [/^"(.*)" appears twice$/, '“$1”出现了两次'],
  [/^only for price lists in (\w+).*$/, '折扣只能用于 $1 价目表（基准价的币种）'],
  // built-in messages of the validation library
  [/^Invalid input: expected .*, received (undefined|null|NaN)$/, '必须填写'],
  [/^Too small: expected string to have >=1 characters$/, '必须填写'],
  [/^Too small: expected string to have >=(\d+) characters$/, '至少 $1 个字符'],
  [/^Too small: expected array to have >=(\d+) items$/, '至少需要 $1 项'],
  [/^Too small: expected number to be >0$/, '必须大于 0'],
  [/^Too small: expected number to be >=(.+)$/, '不能小于 $1'],
  [/^Too big: expected string to have <=(\d+) characters$/, '内容太长，最多 $1 个字符'],
  [/^Too big: expected array to have <=(\d+) items$/, '最多 $1 项'],
  [/^Too big: expected number to be <=(.+)$/, '不能大于 $1'],
  [/^Invalid input: expected int, received .*$/, '必须是整数'],
  [/^Invalid option.*: expected one of (.*)$/, '只能填 $1'],
  [/^Invalid (input|string|URL|option).*$/, '格式不正确'],
];

/** undefined when there is no Chinese text for it. */
export function translate(message: string): string | undefined {
  if (Object.hasOwn(EXACT, message)) return EXACT[message];
  for (const [re, text] of PATTERNS) if (re.test(message)) return message.replace(re, text as string);
  return undefined;
}

const NAME: Record<string, string> = {
  email: '邮箱', name: '名称', password: '密码', code: '验证码', siteName: '站点名称', companyName: '公司', contactName: '联系人', phone: '电话', country: '国家/地区', tier: '等级', role: '角色',
  sku: 'SKU', slug: '网址别名', moq: '起订量', unit: '单位', basePrice: '基准价', samplePrice: '样品价', description: '描述', hsCode: 'HS 编码', originCountry: '原产地', netWeightKg: '净重', grossWeightKg: '毛重',
  currency: '币种', qty: '数量', unitPrice: '单价', discount: '折扣', discountPct: '折扣 %', taxRate: '税率', productName: '品名', variantName: '规格', note: '备注', freight: '运费', duty: '关税', credit: '样品费抵扣',
  destination: '目的地', validUntil: '有效期', sellerNote: '给客户的备注', internalNote: '内部备注', minQty: '起始数量', subject: '主题', body: '正文', title: '标题', url: '链接', label: '名称', value: '数值', rate: '税率',
  amount: '金额', settled: '计入发票金额', paidAt: '收款日期', dueDate: '到期日', reference: '流水号', bankName: '开户行', beneficiary: '收款人', accountNumber: '账号', contactEmail: '联系邮箱', notifyEmail: '通知邮箱',
  themeColor: '主题色', primaryColor: '主题色', whatsapp: 'WhatsApp', timezone: '时区', mailRetentionDays: '邮件保留天数', auditRetentionDays: '操作记录保留天数', on: '日期', shipOn: '发货日期', arriveOn: '预计到达', carrier: '承运商', trackingNumber: '运单号', trackingUrl: '查询链接', instructions: '说明',
};

/** Whole error text: one message, or "path.to.field: problem; …" from the request checks. */
export function errorText(message: string): string {
  const whole = translate(message);
  if (whole) return whole;
  const parts = message.split(/; (?=[\w.]+: )/).map((part) => {
    const [, path, problem] = /^([\w.]+): (.*)$/s.exec(part) ?? [];
    const text = problem && translate(problem);
    if (!path || !text) return part;
    const keys = path.split('.').reverse();
    const row = keys.find((k) => /^\d+$/.test(k));
    const key = keys.find((k) => !/^\d+$/.test(k))!;
    return `${row === undefined ? '' : `第 ${Number(row) + 1} 行 `}${NAME[key] ?? key}：${text}`;
  });
  return parts.join('；');
}
