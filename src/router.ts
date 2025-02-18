type Handler = (request: Request, env: Env) => Promise<Response>;
type Route = {
  path: string;
  method: string;
  handler: Handler;
};

export class Router {
  private routes: Route[] = [];

  add(method: string, path: string, handler: Handler) {
    this.routes.push({ method, path, handler });
    return this;
  }

  async handle(request: Request, env: Env): Promise<Response | null> {
    const url = new URL(request.url);
    const route = this.routes.find(
      r => r.path === url.pathname && r.method === request.method
    );

    return route ? route.handler(request, env) : null;
  }
}