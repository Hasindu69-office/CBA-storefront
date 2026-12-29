import assert from "node:assert/strict"
import test from "node:test"
import { getStarFills } from "../star-rating"

test("fills every star when there are no reviews", () => {
  assert.deepEqual(getStarFills(null, 0), [1, 1, 1, 1, 1])
  assert.deepEqual(getStarFills(undefined, undefined), [1, 1, 1, 1, 1])
  assert.deepEqual(getStarFills(0, 0), [1, 1, 1, 1, 1])
})

test("fills stars to the exact average", () => {
  assert.deepEqual(getStarFills(5, 2), [1, 1, 1, 1, 1])
  assert.deepEqual(getStarFills(4.3, 3), [1, 1, 1, 1, 0.3])
  assert.deepEqual(getStarFills(4.5, 2), [1, 1, 1, 1, 0.5])
  assert.deepEqual(getStarFills(2, 1), [1, 1, 0, 0, 0])
  assert.deepEqual(getStarFills(0.4, 1), [0.4, 0, 0, 0, 0])
})

test("clamps out-of-range averages", () => {
  assert.deepEqual(getStarFills(9, 1), [1, 1, 1, 1, 1])
  assert.deepEqual(getStarFills(-2, 1), [0, 0, 0, 0, 0])
})
