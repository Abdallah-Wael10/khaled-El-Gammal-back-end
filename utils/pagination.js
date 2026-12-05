const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

/**
 * Normalize page/limit and compute skip for offset pagination.
 * Clamps page to the last page when total > 0 and requested page is past the end.
 */
function resolvePagination({ page, limit, total }) {
  const safeLimit = Math.min(
    Math.max(Number(limit) || DEFAULT_LIMIT, 1),
    MAX_LIMIT
  );
  const totalPages = total > 0 ? Math.ceil(total / safeLimit) : 0;

  let safePage = Math.max(Number(page) || DEFAULT_PAGE, 1);
  if (totalPages > 0 && safePage > totalPages) {
    safePage = totalPages;
  }

  const skip = totalPages === 0 ? 0 : (safePage - 1) * safeLimit;

  return {
    page: safePage,
    limit: safeLimit,
    skip,
    total,
    totalPages,
    hasNext: totalPages > 0 && safePage < totalPages,
    hasPrev: safePage > 1 && totalPages > 0,
  };
}

function buildPaginationMeta({ page, limit, total, totalPages, hasNext, hasPrev }) {
  return {
    page,
    limit,
    total,
    totalPages,
    hasNext,
    hasPrev,
  };
}

module.exports = {
  DEFAULT_PAGE,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  resolvePagination,
  buildPaginationMeta,
};
