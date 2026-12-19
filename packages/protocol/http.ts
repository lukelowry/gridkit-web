import contract from './http.json' with { type: 'json' };

export const { manifestHeader, approvalHeader, inputs, recording, relay, timing } = contract;
export const fileNamePattern = new RegExp('^' + contract.parameters.name + '$');
export const manifestPattern = new RegExp('^' + contract.manifestPattern + '$');
export const approvalPattern = new RegExp('^' + contract.approvalPattern + '$');

type Name = keyof typeof contract.operations;
type Parameter = keyof typeof contract.parameters;
type Values = Partial<Record<Parameter, string | number>>;
export interface Operation {
  readonly name: Name;
  readonly method: string;
  readonly target: string;
  readonly media?: string;
}

// Compile the same relative template for outgoing requests and incoming relay traffic.
const routes = (Object.keys(contract.operations) as Name[]).map(name => {
  const spec = contract.operations[name];
  const template = spec.path + ('query' in spec ? '?' + spec.query + '={' + spec.query + '}' : '');
  const parts = template.split(/\{(\w+)\}/);
  const pattern = parts.map((part, i) => {
    if (i % 2 === 0) return part.replace(/[^\w/]/g, '\\$&');
    const rule = contract.parameters[part as Parameter];
    if (!rule) throw new Error('Unknown HTTP parameter ' + part);
    return '(' + rule + ')';
  }).join('');
  const route = { name, method: spec.method, ...'media' in spec && { media: spec.media } };
  const arity = parts.filter((_, i) => i % 2).length;
  return { route, parts, arity, accepts: new RegExp('^' + pattern + '$') };
});

export function match(method: string, target: string): Operation | undefined {
  const entry = routes.find(({ route, accepts }) => route.method === method && accepts.test(target));
  if (entry) return { ...entry.route, target };
}

export function operation(name: Name, values: Values = {}): Operation {
  const { route, parts, arity, accepts } = routes.find(entry => entry.route.name === name)!;
  const target = parts.map((part, i) => i % 2 ? values[part as Parameter] ?? '' : part).join('');
  if (Object.keys(values).length !== arity || !accepts.test(target))
    throw new Error('Invalid parameters for ' + name);
  return { ...route, target };
}
