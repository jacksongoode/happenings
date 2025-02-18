import { Router } from './router';
import { KVLinkService } from './services/links';
import { EventParserService } from './services/ai';
import { normalizeEventUrl } from './utils/url-utils';

// Define the expected request body types
interface UrlRequest {
  url: string;
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export interface Env {
  HAPPENINGS: KVNamespace;
  GROQ_API_KEY: string;
  ASSETS?: { fetch: typeof fetch };
}

export function createApiRouter(env: Env): Router {
  // Add debug logging
  console.log('Router initialization - API Key present:', !!env.GROQ_API_KEY);

  const links = new KVLinkService(env.HAPPENINGS);
  const router = new Router();

  const jsonResponse = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json'
      }
    });

  // Handle CORS preflight for all API routes
  router.add('OPTIONS', '/api/*', async () => new Response(null, {
    headers: corsHeaders
  }));

  // GET /api/links - Get all links
  router.add('GET', '/api/links', async () => {
    try {
      const entries = await links.getLinks();
      return jsonResponse(entries);
    } catch (error) {
      return jsonResponse({ error: 'Failed to fetch links' }, 500);
    }
  });

  // POST /api/links - Add new link
  router.add('POST', '/api/links', async (request) => {
    try {
      const body = await request.json() as UrlRequest;
      if (!body.url) throw new Error('URL is required');

      const cleanedUrl = normalizeEventUrl(body.url);
      return jsonResponse(await links.addLink(cleanedUrl));
    } catch (error) {
      console.error('Add link error:', error);
      const errorMessage = error instanceof Error ? error.message : 'Invalid request';
      return jsonResponse({ error: errorMessage }, 400);
    }
  });

  // POST /api/analyze - Analyze URL
  router.add('POST', '/api/analyze', async (request) => {
    try {
      const { url } = await request.json();
      if (!url) throw new Error('URL is required');

      // First analyze without saving
      const ai = new EventParserService(env.GROQ_API_KEY, env.HAPPENINGS);
      const details = await ai.parseEventDetails(url);

      // Add validation check for required fields
      if (!details || !details.title || !details.date) {
        console.error('Missing required fields in analysis:', details);
        return jsonResponse({
          success: false,
          error: 'Failed to parse event details'
        }, 400);
      }

      // If details are valid, save the link and update
      await links.addLink(url);
      const entries = await links.updateLinkDetails(url, details);

      return jsonResponse({
        success: true,
        entries
      });
    } catch (error) {
      console.error('Analysis error:', error);
      return jsonResponse({
        success: false,
        error: error instanceof Error ? error.message : 'Analysis failed'
      }, 500);
    }
  });

  // DELETE /api/links - Delete link
  router.add('DELETE', '/api/links', async (request) => {
    try {
      const body = await request.json() as UrlRequest;
      if (!body.url) throw new Error('URL is required');

      // Decode the URL if it's encoded
      const decodedUrl = decodeURIComponent(body.url);

      try {
        new URL(decodedUrl);
      } catch (urlError) {
        return jsonResponse({
          success: false,
          error: 'Invalid URL',
          details: 'Please provide a valid URL'
        }, 400);
      }

      const entries = await links.deleteLink(decodedUrl);
      return jsonResponse({
        success: true,
        entries
      });
    } catch (error) {
      console.error('Delete error:', error);  // Add logging
      return jsonResponse({
        success: false,
        error: 'Failed to delete link',
        details: error instanceof Error ? error.message : 'Unknown error'
      }, 500);
    }
  });

  // POST /api/links/clear - Clear all links
  router.add('POST', '/api/links/clear', async () => {
    try {
      const data = await links.clearAll();
      return jsonResponse({ success: true, entries: data });
    } catch (error) {
      return jsonResponse({
        success: false,
        error: 'Failed to clear links',
        details: error instanceof Error ? error.message : 'Unknown error'
      }, 500);
    }
  });

  // POST /api/links/force-clear - Force clear everything
  router.add('POST', '/api/links/force-clear', async () => {
    try {
      // Delete the entire namespace
      await env.HAPPENINGS.delete('links');

      // Delete all cached analyses
      const list = await env.HAPPENINGS.list();
      await Promise.all(list.keys.map((key: { name: string }) => env.HAPPENINGS.delete(key.name)));

      return jsonResponse({
        success: true,
        message: 'Database completely reset'
      });
    } catch (error) {
      return jsonResponse({
        success: false,
        error: 'Failed to force clear',
        details: error instanceof Error ? error.message : 'Unknown error'
      }, 500);
    }
  });

  return router;
}