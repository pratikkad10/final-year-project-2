export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'Legal Research Assistant API',
    version: '1.0.0',
    description:
      'API for Indian court judgment management, hybrid legal retrieval and retrieval-augmented question answering with independently verified citations. All endpoints except authentication require a bearer access token. Document data is always scoped to the authenticated user.',
  },
  servers: [{ url: '/api', description: 'Current deployment' }],
  tags: [
    { name: 'Auth' },
    { name: 'Documents' },
    { name: 'Search' },
    { name: 'Chat' },
    { name: 'Analysis' },
    { name: 'Research' },
    { name: 'Reports' },
    { name: 'Dashboard' },
    { name: 'Admin' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: { type: 'object', additionalProperties: true },
              requestId: { type: 'string' },
            },
          },
        },
      },
      Citation: {
        type: 'object',
        properties: {
          chunkId: { type: 'string', format: 'uuid' },
          documentId: { type: 'string', format: 'uuid' },
          documentTitle: { type: 'string' },
          caseName: { type: 'string', nullable: true },
          court: { type: 'string', nullable: true },
          pageNumber: { type: 'integer' },
          paragraphNumber: { type: 'integer', nullable: true },
          excerpt: { type: 'string' },
          verified: { type: 'boolean' },
          rank: { type: 'integer' },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['email', 'fullName', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          fullName: { type: 'string' },
          password: { type: 'string', minLength: 8 },
        },
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': {
      get: { tags: ['Auth'], summary: 'Service health', security: [], responses: { '200': { description: 'OK' } } },
    },
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Create an account',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RegisterRequest' } } },
        },
        responses: {
          '201': { description: 'Created; refresh cookie set' },
          '409': { description: 'Email already registered' },
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Log in',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } },
        },
        responses: { '200': { description: 'Access token + refresh cookie' }, '401': { description: 'Invalid credentials' } },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Rotate the refresh token (cookie based)',
        security: [],
        responses: { '200': { description: 'New access token' }, '401': { description: 'Invalid or reused token' } },
      },
    },
    '/auth/me': {
      get: { tags: ['Auth'], summary: 'Current profile and permissions', responses: { '200': { description: 'Profile' } } },
    },
    '/auth/sessions': {
      get: { tags: ['Auth'], summary: 'List active sessions', responses: { '200': { description: 'Sessions' } } },
    },
    '/auth/2fa/status': {
      get: {
        tags: ['Auth'],
        summary: 'Two-factor status and remaining recovery codes',
        responses: { '200': { description: 'Status' } },
      },
    },
    '/auth/2fa/setup': {
      post: {
        tags: ['Auth'],
        summary: 'Start TOTP enrolment (secret, otpauth URL, QR SVG)',
        responses: { '200': { description: 'Enrolment payload' }, '409': { description: 'Already enabled' } },
      },
    },
    '/auth/2fa/enable': {
      post: {
        tags: ['Auth'],
        summary: 'Confirm an authenticator code and receive recovery codes',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', required: ['code'], properties: { code: { type: 'string' } } },
            },
          },
        },
        responses: { '200': { description: 'Recovery codes (shown once)' }, '422': { description: 'Invalid code' } },
      },
    },
    '/auth/2fa/disable': {
      post: {
        tags: ['Auth'],
        summary: 'Turn two-factor off; code plus password when the account has one',
        responses: { '200': { description: 'Disabled' }, '422': { description: 'Invalid code or password' } },
      },
    },
    '/auth/2fa/recovery-codes': {
      post: {
        tags: ['Auth'],
        summary: 'Regenerate recovery codes',
        responses: { '200': { description: 'New codes (shown once)' }, '422': { description: 'Invalid code' } },
      },
    },
    '/auth/2fa/verify': {
      post: {
        tags: ['Auth'],
        summary: 'Complete a two-factor sign-in with the challenge ticket',
        security: [],
        responses: {
          '200': { description: 'Access token + refresh cookie' },
          '401': { description: 'Invalid or expired ticket/code' },
        },
      },
    },
    '/auth/oauth/providers': {
      get: {
        tags: ['Auth'],
        summary: 'Which identity providers are configured',
        security: [],
        responses: { '200': { description: 'Provider availability' } },
      },
    },
    '/auth/oauth/{provider}/start': {
      get: {
        tags: ['Auth'],
        summary: 'Begin Google or Microsoft authorization (browser navigation)',
        security: [],
        parameters: [
          {
            name: 'provider',
            in: 'path',
            required: true,
            schema: { type: 'string', enum: ['google', 'microsoft'] },
          },
        ],
        responses: { '302': { description: 'Redirect to the identity provider' } },
      },
    },
    '/auth/oauth/{provider}/callback': {
      get: {
        tags: ['Auth'],
        summary: 'Identity provider callback',
        security: [],
        parameters: [
          {
            name: 'provider',
            in: 'path',
            required: true,
            schema: { type: 'string', enum: ['google', 'microsoft'] },
          },
        ],
        responses: { '302': { description: 'Redirect to the app with a refresh cookie or a 2FA ticket' } },
      },
    },
    '/documents': {
      get: {
        tags: ['Documents'],
        summary: 'List and filter judgments',
        parameters: [
          { name: 'query', in: 'query', schema: { type: 'string' } },
          { name: 'court', in: 'query', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
        ],
        responses: { '200': { description: 'Paginated judgments' } },
      },
      post: {
        tags: ['Documents'],
        summary: 'Upload a PDF judgment',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
            },
          },
        },
        responses: { '201': { description: 'Queued for processing' }, '409': { description: 'Duplicate PDF' } },
      },
    },
    '/documents/{id}': {
      get: {
        tags: ['Documents'],
        summary: 'Judgment detail with processing history',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': { description: 'Detail' }, '404': { description: 'Not found or not owned' } },
      },
    },
    '/documents/{id}/file': {
      get: {
        tags: ['Documents'],
        summary: 'Temporary signed URL for the private PDF',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': { description: 'Signed URL' } },
      },
    },
    '/search': {
      post: {
        tags: ['Search'],
        summary: 'Hybrid semantic + keyword legal search',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['query'],
                properties: {
                  query: { type: 'string' },
                  mode: { type: 'string', enum: ['hybrid', 'semantic', 'keyword'] },
                  documentIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
                  court: { type: 'string' },
                  judge: { type: 'string' },
                  provision: { type: 'string' },
                  tags: { type: 'array', items: { type: 'string' } },
                },
              },
            },
          },
        },
        responses: { '200': { description: 'Ranked passages with page references' } },
      },
    },
    '/chat/sessions': {
      get: { tags: ['Chat'], summary: 'List conversations', responses: { '200': { description: 'Sessions' } } },
      post: { tags: ['Chat'], summary: 'Create a conversation', responses: { '201': { description: 'Session' } } },
    },
    '/chat/sessions/{id}/messages': {
      post: {
        tags: ['Chat'],
        summary: 'Ask a question; streams Server-Sent Events',
        description:
          'Events: `start`, `token` (incremental text), `done` (final verified answer with citations) and `error`. Citations are verified against the database before the `done` event is sent.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', properties: { question: { type: 'string' } } } } },
        },
        responses: { '200': { description: 'text/event-stream' } },
      },
    },
    '/analysis/summary': {
      post: {
        tags: ['Analysis'],
        summary: 'Generate a structured judgment summary',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['documentId'],
                properties: { documentId: { type: 'string', format: 'uuid' }, refresh: { type: 'boolean' } },
              },
            },
          },
        },
        responses: { '200': { description: 'Summary with verified citations' } },
      },
    },
    '/analysis/compare': {
      post: {
        tags: ['Analysis'],
        summary: 'Compare two to four judgments and persist the result in comparison history',
        responses: { '200': { description: 'Structured comparison with citations' } },
      },
    },
    '/analysis/comparisons': {
      get: {
        tags: ['Analysis'],
        summary: 'List saved judgment comparison history',
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
          { name: 'query', in: 'query', schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'Paginated comparison history' } },
      },
      delete: {
        tags: ['Analysis'],
        summary: 'Clear all saved comparisons for the signed-in user',
        responses: { '200': { description: 'Deleted comparison count' } },
      },
    },
    '/analysis/comparisons/{id}': {
      get: {
        tags: ['Analysis'],
        summary: 'Retrieve a saved judgment comparison',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': { description: 'Saved comparison detail' }, '404': { description: 'Not found' } },
      },
      delete: {
        tags: ['Analysis'],
        summary: 'Delete a saved judgment comparison',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { '204': { description: 'Deleted' }, '404': { description: 'Not found' } },
      },
    },
    '/analysis/entities': {
      post: { tags: ['Analysis'], summary: 'Extract legal entities', responses: { '200': { description: 'Entities' } } },
    },
    '/analysis/timeline': {
      post: { tags: ['Analysis'], summary: 'Extract a legal timeline', responses: { '200': { description: 'Events' } } },
    },
    '/research/projects': {
      get: { tags: ['Research'], summary: 'List research projects', responses: { '200': { description: 'Projects' } } },
      post: { tags: ['Research'], summary: 'Create a research project', responses: { '201': { description: 'Project' } } },
    },
    '/research/citations': {
      get: { tags: ['Research'], summary: 'List saved citations', responses: { '200': { description: 'Citations' } } },
      post: {
        tags: ['Research'],
        summary: 'Save a verified citation (page and excerpt are derived from the stored passage)',
        responses: { '201': { description: 'Citation' } },
      },
    },
    '/reports/projects/{id}': {
      get: {
        tags: ['Reports'],
        summary: 'Export a research report',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'format', in: 'query', schema: { type: 'string', enum: ['pdf', 'docx', 'csv'] } },
        ],
        responses: { '200': { description: 'Report file' } },
      },
    },
    '/dashboard': {
      get: { tags: ['Dashboard'], summary: 'Aggregated user dashboard data', responses: { '200': { description: 'Dashboard' } } },
    },
    '/admin/users': {
      get: { tags: ['Admin'], summary: 'List users (administrators only)', responses: { '200': { description: 'Users' } } },
    },
    '/admin/health': {
      get: { tags: ['Admin'], summary: 'System health', responses: { '200': { description: 'Health' } } },
    },
  },
};
