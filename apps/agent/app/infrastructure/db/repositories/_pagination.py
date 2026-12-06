"""Single round trip pagination helpers for SQLAlchemy list queries."""

from collections.abc import Sequence
from typing import Any

from sqlalchemy import ColumnElement, Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

TOTAL_LABEL = "_total"


async def fetch_page_with_total(
    session: AsyncSession,
    stmt: Select[*tuple[Any, ...]],
    *,
    count_column: ColumnElement[Any] | InstrumentedAttribute[Any],
    conditions: Sequence[ColumnElement[bool]],
    offset: int,
) -> tuple[list[tuple[Any, ...]], int]:
    """Run a paginated select and its total count in one database round trip.

    `stmt` must already carry its filters, ordering, offset and limit. A
    `count(*) OVER ()` column is appended, so each returned row ends with the
    total; callers read the leading columns as usual. Only a page past the end
    (no rows at a non-zero offset) needs a second, count-only query.
    """
    counted = stmt.add_columns(func.count().over().label(TOTAL_LABEL))
    rows = [tuple(row) for row in (await session.execute(counted)).all()]
    if rows:
        return rows, int(rows[0][-1])
    if offset == 0:
        return [], 0
    total = (
        await session.execute(select(func.count(count_column)).where(*conditions))
    ).scalar_one()
    return [], int(total)
