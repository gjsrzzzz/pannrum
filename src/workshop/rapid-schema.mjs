import { z } from 'zod';
// Only the subset authored in Workshop is accepted. Bound the tree before
// recursive schema parsing or layout of externally supplied projects.
const id = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[^/]+$/);
const basis = z.union([z.number(), z.enum(['minimum', 'preferred'])]);
const measure = {
  basis: basis.optional(),
  spring: z.number().positive().optional(),
  locked: z.boolean().optional(),
};
const dimension = z.union([basis, z.strictObject(measure)]).optional();
const edge = z
  .union([
    basis,
    z.strictObject({
      ...measure,
      preferredLength: z.number().optional(),
      to: id.optional(),
      edge: z.enum(['left', 'top', 'right', 'bottom']).optional(),
      tie: z.boolean().optional(),
      clamp: z.boolean().optional(),
    }).refine(
      (link) => link.preferredLength === undefined || (link.basis === 'preferred' && link.to === undefined),
      'Preferred length needs a preferred boundary connection',
    ),
  ])
  .optional();
const alignment = z
  .strictObject({ group: id, align: z.enum(['start', 'center', 'end', 'stretch']).optional() })
  .optional();
const size = { width: z.number().positive(), height: z.number().positive() };
const layout = z.strictObject({
  name: id,
  extends: id.optional(),
  minWidth: z.number().nonnegative().max(8192).optional(),
  maxWidth: z.number().positive().max(8192).optional(),
  marginUnit: z.number().nonnegative().max(8192).optional(),
  items: z.array(z.strictObject({
    id,
    left: edge.nullable(), right: edge.nullable(), top: edge.nullable(), bottom: edge.nullable(),
    width: dimension.nullable(), height: dimension.nullable(),
    text: z.string().max(4000).optional(),
    fontSize: z.number().min(1).max(600).optional(),
    color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  })).max(250),
});
const group = z.lazy(() =>
  z.strictObject({
    ...size,
    strategy: z.enum(['layout', 'balanced', 'scale']).optional(),
    responsiveness: z.number().min(0).max(1).optional(),
    marginUnit: z.number().nonnegative().max(8192).optional(),
    belowMinimum: z.enum(['fit', 'clamp']).optional(),
    layouts: z.array(layout).max(32).optional(),
    guides: z
      .array(
        z.union([
          z.strictObject({ id, axis: z.enum(['x', 'y']), at: z.number() }),
          z.strictObject({ id, axis: z.enum(['x', 'y']), before: edge, after: edge }),
        ]),
      )
      .max(100)
      .optional(),
    items: z
      .array(
        z.strictObject({
          id,
          width: dimension,
          height: dimension,
          left: edge,
          right: edge,
          top: edge,
          bottom: edge,
          equalWidth: alignment,
          equalHeight: alignment,
          group: group.optional(),
          independentScale: z.boolean().optional(),
          preferred: z.object(size).optional(),
          margin: z.number().nonnegative().optional(),
        }),
      )
      .min(1)
      .max(250),
  }),
);
const bounded = z.custom((root) => {
  const stack = [[root, 1]];
  let count = 0;
  while (stack.length) {
    const [node, depth] = stack.pop();
    if (depth > 16 || !Array.isArray(node?.items) || (count += node.items.length) > 500) return false;
    for (const item of node.items) if (item?.group) stack.push([item.group, depth + 1]);
  }
  return true;
});
export const rapidMember = z.strictObject({
  version: z.literal(1),
  path: z.array(id).min(1).max(16),
  scale: z.number().positive(),
  root: z
    .strictObject({
      ...size,
      angle: z.number().min(-360).max(360),
      dx: z.number(),
      dy: z.number(),
      definition: bounded.pipe(group),
      name: z.string().min(1).max(160).optional(),
    })
    .optional(),
});
