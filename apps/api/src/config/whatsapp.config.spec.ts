import whatsappConfig from './whatsapp.config';

describe('whatsapp config', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  const vars = [
    'WHATSAPP_BUSINESS_ACCOUNT_ID', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_API_VERSION', 'WHATSAPP_TEMPLATE_NAME',
    'WHATSAPP_DRAWING_TEMPLATE_NAME', 'WHATSAPP_TEMPLATE_LANGUAGE', 'WHATSAPP_WEBHOOK_VERIFY_TOKEN', 'WHATSAPP_APP_SECRET',
  ];

  it('defaults every credential to empty (channel not live) with the API version and language defaults', () => {
    for (const v of vars) delete process.env[v];
    expect(whatsappConfig()).toEqual({
      businessAccountId: '', phoneNumberId: '', accessToken: '', apiVersion: 'v21.0', templateName: '',
      drawingTemplateName: '', templateLanguage: 'en_US', webhookVerifyToken: '', appSecret: '',
    });
  });

  it('reads every WHATSAPP_* variable', () => {
    Object.assign(process.env, {
      WHATSAPP_BUSINESS_ACCOUNT_ID: 'ba', WHATSAPP_PHONE_NUMBER_ID: 'pn', WHATSAPP_ACCESS_TOKEN: 'tok', WHATSAPP_API_VERSION: 'v22.0',
      WHATSAPP_TEMPLATE_NAME: 'notify', WHATSAPP_DRAWING_TEMPLATE_NAME: 'drawing', WHATSAPP_TEMPLATE_LANGUAGE: 'ar',
      WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'vt', WHATSAPP_APP_SECRET: 'as',
    });
    expect(whatsappConfig()).toEqual({
      businessAccountId: 'ba', phoneNumberId: 'pn', accessToken: 'tok', apiVersion: 'v22.0', templateName: 'notify',
      drawingTemplateName: 'drawing', templateLanguage: 'ar', webhookVerifyToken: 'vt', appSecret: 'as',
    });
  });
});
