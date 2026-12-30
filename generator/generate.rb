# frozen_string_literal: true

# Puzzle generator (SPEC.md Sections 3 and 5). Ruby stdlib only.
#
#   ruby generator/generate.rb [seed]
#
# The same seed always produces the same public/levels.json.

require "json"
require "fileutils"

DEFAULT_SEED = 20_261_230
SIZES = [6, 7, 8].freeze
QUOTAS = { "easy" => 10, "medium" => 10 }.freeze # per size; "hard" is discarded
MAX_ATTEMPTS = 2_000_000 # per size, guards against an endless loop
OUTPUT = File.expand_path("../public/levels.json", __dir__)

ORTHOGONAL = [[-1, 0], [1, 0], [0, -1], [0, 1]].freeze

# Step 1: place N cats by backtracking, with randomized row and column order.
# Returns an array where cols[row] is the column of that row's cat.
def random_solution(n, rng)
  rows = (0...n).to_a.shuffle(random: rng)
  cols = Array.new(n)

  place = lambda do |i|
    return true if i == n

    row = rows[i]
    (0...n).to_a.shuffle(random: rng).each do |col|
      next if cols.include?(col)
      # Rows and columns are unique, so only diagonal touching remains.
      next if [row - 1, row + 1].any? { |r| r.between?(0, n - 1) && cols[r] && (cols[r] - col).abs <= 1 }

      cols[row] = col
      return true if place.call(i + 1)

      cols[row] = nil
    end
    false
  end

  place.call(0) ? cols : nil
end

# Step 2: seed one region per cat, then grow by random orthogonal expansion.
def grow_regions(n, cols, rng)
  grid = Array.new(n) { Array.new(n) }
  frontier = [] # [row, col, region] candidates for expansion

  claim = lambda do |r, c, id|
    grid[r][c] = id
    ORTHOGONAL.each do |dr, dc|
      nr = r + dr
      nc = c + dc
      frontier << [nr, nc, id] if nr.between?(0, n - 1) && nc.between?(0, n - 1) && !grid[nr][nc]
    end
  end

  cols.each_with_index { |c, r| claim.call(r, c, r) }

  until frontier.empty?
    i = rng.rand(frontier.size)
    r, c, id = frontier[i]
    frontier[i] = frontier.last
    frontier.pop
    claim.call(r, c, id) unless grid[r][c]
  end

  grid
end

# Step 3: count solutions row by row, stopping as soon as `limit` is reached.
def count_solutions(grid, limit = 2)
  n = grid.size
  count = 0

  search = lambda do |row, used_cols, used_regions, prev_col|
    if row == n
      count += 1
      next
    end

    n.times do |col|
      region_bit = 1 << grid[row][col]
      next if used_cols[col] == 1 || used_regions & region_bit != 0
      next if prev_col && (col - prev_col).abs <= 1

      search.call(row + 1, used_cols | (1 << col), used_regions | region_bit, col)
      break if count >= limit
    end
  end

  search.call(0, 0, 0, nil)
  count
end

# Step 4: difficulty grading by simulating human deduction.
# Cell sets are bitmasks, with bit (row * n + col) standing for one cell.
class Grader
  def initialize(grid)
    @n = grid.size
    cells = (0...@n * @n).to_a
    mask = ->(&test) { cells.select { |i| test.call(*i.divmod(@n)) }.sum { |i| 1 << i } }

    @rows = Array.new(@n) { |k| mask.call { |r, _| r == k } }
    @cols = Array.new(@n) { |k| mask.call { |_, c| c == k } }
    @regions = Array.new(@n) { |k| mask.call { |r, c| grid[r][c] == k } }

    # Everything ruled out by a cat on cell i (including i itself).
    @attacks = cells.map do |i|
      row, col = i.divmod(@n)
      mask.call do |r, c|
        r == row || c == col || grid[r][c] == grid[row][col] || ((r - row).abs <= 1 && (c - col).abs <= 1)
      end
    end
  end

  # Returns [difficulty, cats], where cats are the cells deduced (nil if hard).
  def grade
    cats = solve(subsets: false)
    return ["easy", cats] if cats

    cats = solve(subsets: true)
    return ["medium", cats] if cats

    ["hard", nil]
  end

  private

  def solve(subsets:)
    candidates = (1 << (@n * @n)) - 1
    cats = []

    while cats.size < @n
      single = find_single(candidates)
      if single
        cats << single
        candidates &= ~@attacks[single]
        next
      end

      eliminated = subsets ? find_subset_elimination(candidates) : 0
      return nil if eliminated.zero?

      candidates &= ~eliminated
    end

    cats.sort.map { |i| i.divmod(@n) }
  end

  # A row, column, or region with exactly one candidate cell left.
  def find_single(candidates)
    [@rows, @cols, @regions].each do |units|
      units.each do |unit|
        left = unit & candidates
        return left.bit_length - 1 if left != 0 && (left & (left - 1)).zero?
      end
    end
    nil
  end

  # If k units of one kind have all their candidates inside k units of another
  # kind, the rest of those k units can be eliminated. k = 1 is plain
  # intersection logic (e.g. "Region A lies entirely in Row R").
  def find_subset_elimination(candidates)
    pairs = [[@regions, @rows], [@regions, @cols], [@rows, @regions], [@cols, @regions]]

    # Smallest subsets first, the way a person would look for them.
    (1...@n).each do |k|
      pairs.each do |sources, targets|
        open_units = sources.map { |u| u & candidates }.reject(&:zero?)
        open_units.combination(k) do |group|
          inside = group.reduce(0, :|)
          covering = targets.select { |t| t & inside != 0 }
          next unless covering.size == k

          eliminated = covering.reduce(0, :|) & candidates & ~inside
          return eliminated if eliminated != 0
        end
      end
    end
    0
  end
end

def generate_size(n, rng)
  found = QUOTAS.keys.to_h { |d| [d, []] }
  seen = {}
  attempts = 0

  until QUOTAS.all? { |d, quota| found[d].size >= quota }
    attempts += 1
    abort "Gave up on #{n}x#{n} after #{MAX_ATTEMPTS} attempts" if attempts > MAX_ATTEMPTS

    cols = random_solution(n, rng)
    grid = grow_regions(n, cols, rng)
    next if seen[grid] || count_solutions(grid) != 1

    difficulty, deduced = Grader.new(grid).grade
    next unless found.key?(difficulty) && found[difficulty].size < QUOTAS[difficulty]

    solution = cols.each_with_index.map { |c, r| [r, c] }
    # Sound deductions on a unique puzzle must land on the known solution.
    raise "grader bug: #{deduced} != #{solution}" unless deduced == solution

    seen[grid] = true
    found[difficulty] << { regions: grid, solution: solution }
  end

  warn "#{n}x#{n}: #{found.map { |d, list| "#{list.size} #{d}" }.join(', ')} (#{attempts} attempts)"

  # Sorted easy first, then medium; ids follow that order.
  found.flat_map { |d, list| list.map { |p| [d, p] } }.each_with_index.map do |(difficulty, p), i|
    { id: format("%dx%d-%03d", n, n, i + 1), size: n, difficulty: difficulty, **p }
  end
end

if $PROGRAM_NAME == __FILE__
  seed = ARGV[0] ? Integer(ARGV[0]) : DEFAULT_SEED
  rng = Random.new(seed)
  levels = SIZES.flat_map { |n| generate_size(n, rng) }

  FileUtils.mkdir_p(File.dirname(OUTPUT))
  # One level per line keeps the file compact but diffable.
  File.write(OUTPUT, "{\"levels\": [\n#{levels.map { |l| JSON.generate(l) }.join(",\n")}\n]}\n")
  warn "Wrote #{levels.size} levels to #{OUTPUT} (seed #{seed})"
end
