export const openapi = {
  openapi: '3.0.3',
  info: { title: 'ChaloSave API', version: '1.0.0', description: 'API for user-reported savings challenges. ChaloSave never holds or verifies money.' },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Envelope: { type: 'object', properties: { success: { type: 'boolean' }, message: { type: 'string' }, data: {} } },
      Access: {
        type: 'object',
        required: ['status', 'mode', 'serverTime'],
        properties: {
          status: { type: 'string', enum: ['trial_active', 'trial_expired', 'subscription_active', 'no_entitlement'] },
          mode: { type: 'string', enum: ['full_access', 'read_only'] },
          trial: { type: 'object', nullable: true, properties: { startedAt: { type: 'string', format: 'date-time' }, endsAt: { type: 'string', format: 'date-time' } } },
          subscription: { type: 'object', nullable: true, properties: { planId: { type: 'string' }, startsAt: { type: 'string', format: 'date-time' }, endsAt: { type: 'string', format: 'date-time' } } },
          serverTime: { type: 'string', format: 'date-time' },
        },
      },
      ReadOnlyError: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          code: { type: 'string', enum: ['TRIAL_EXPIRED', 'ACCESS_READ_ONLY'] },
          message: { type: 'string' },
          access: { $ref: '#/components/schemas/Access' },
        },
      },
      SavingsEntry: { type: 'object', required: ['userChallengeId', 'amount'], properties: { userChallengeId: { type: 'string' }, amount: { example: '5.00', description: 'Decimal amount; converted and stored as minor units' }, savedAt: { type: 'string', format: 'date-time' }, note: { type: 'string' } } },
    },
  },
  paths: {
    '/auth/register': {
      post: {
        summary: 'Register user',
        requestBody: { required: true, content: { 'application/json': { example: { fullName: 'Chanda Mwila', email: 'chanda@example.com', phone: '0971234567', password: 'SecurePass1', termsAccepted: true } } } },
        responses: { 201: { description: 'Registered' }, 409: { description: 'Duplicate account' } },
      },
    },
    '/auth/login': { post: { summary: 'Login using email or phone', responses: { 200: { description: 'Tokens and current access returned' } } } },
    '/users/me': {
      get: { summary: 'Get authenticated profile and server-evaluated access', security: [{ bearerAuth: [] }], responses: { 200: { description: 'Profile and current access returned' } } },
      patch: { summary: 'Update permitted profile fields', security: [{ bearerAuth: [] }], responses: { 200: { description: 'Profile updated; entitlement fields are not accepted' } } },
      delete: { summary: 'Permanently delete the authenticated account and associated personal data', security: [{ bearerAuth: [] }], responses: { 200: { description: 'Account and associated data deleted' } } },
    },
    '/groups': {
      get: { summary: 'List groups the authenticated user belongs to', security: [{ bearerAuth: [] }], responses: { 200: { description: 'Memberships returned' } } },
      post: { summary: 'Create a group', security: [{ bearerAuth: [] }], responses: { 201: { description: 'Group created' } } },
    },
    '/groups/discover': { get: { summary: 'Browse public groups', security: [{ bearerAuth: [] }], responses: { 200: { description: 'Public groups returned' } } } },
    '/groups/{id}/join': { post: { summary: 'Join a public group', security: [{ bearerAuth: [] }], responses: { 201: { description: 'Joined group' }, 403: { description: 'Group is private' } } } },
    '/groups/{id}/members': {
      get: { summary: 'List group members', security: [{ bearerAuth: [] }], responses: { 200: { description: 'Members returned' } } },
      post: { summary: 'Add a member (group owner only)', security: [{ bearerAuth: [] }], responses: { 201: { description: 'Member added' } } },
    },
    '/groups/{id}/messages': {
      get: {
        summary: 'Read group chat history',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }, { name: 'before', in: 'query', schema: { type: 'string', format: 'date-time' } }],
        responses: { 200: { description: 'Messages returned in chronological order' } },
      },
    },
    '/groups/{id}/members/me': { delete: { summary: 'Leave a group', security: [{ bearerAuth: [] }], responses: { 200: { description: 'Left group' } } } },
    '/challenges': {
      get: { summary: 'Browse active challenge templates', parameters: [{ name: 'page', in: 'query' }, { name: 'category', in: 'query' }], responses: { 200: { description: 'Challenge page' } } },
      post: { summary: 'Create a template (admin)', security: [{ bearerAuth: [] }], responses: { 201: { description: 'Created' } } },
    },
    '/challenges/{id}/start': { post: { summary: 'Start a template challenge', security: [{ bearerAuth: [] }], responses: { 201: { description: 'Participation created' } } } },
    '/savings': {
      post: {
        summary: 'Record independently saved money',
        description: 'This creates a self-reported record, not a financial transaction. Send Idempotency-Key on retry-safe creates.',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'Idempotency-Key', in: 'header' }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/SavingsEntry' } } } },
        responses: { 201: { description: 'Recorded' }, 200: { description: 'Idempotent replay' }, 403: { description: 'Read-only access', content: { 'application/json': { schema: { $ref: '#/components/schemas/ReadOnlyError' } } } } },
      },
      get: { summary: 'List own records', security: [{ bearerAuth: [] }] },
    },
    '/dashboard': { get: { summary: 'Get dashboard summary', security: [{ bearerAuth: [] }] } },
  },
};
