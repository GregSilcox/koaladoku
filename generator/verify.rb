# frozen_string_literal: true

# Independent check of public/levels.json against SPEC.md Sections 5 and 6.
# Deliberately shares no code with generate.rb, so a generator bug cannot
# hide itself here.
#
#   ruby generator/verify.rb [path/to/levels.json]
#
# Exits 0 only if every puzzle passes.

require "json"

DIFFICULTIES = %w[easy medium hard].freeze
SUPPORTED_SIZES = [6, 7, 8, 9].freeze

def dimension_errors(level)
  n = level["size"]
  regions = level["regions"]
  return ["size #{n.inspect} is not one of #{SUPPORTED_SIZES}"] unless n.is_a?(Integer) && SUPPORTED_SIZES.include?(n)
  return ["regions does not have #{n} rows"] unless regions.is_a?(Array) && regions.size == n
  return ["a regions row does not have length #{n}"] unless regions.all? { |row| row.is_a?(Array) && row.size == n }
  return ["region ids must be integers 0..#{n - 1}"] unless regions.flatten.all? { |v| v.is_a?(Integer) && v.between?(0, n - 1) }

  []
end

# Every id 0..N-1 must exist and be one orthogonally connected blob.
def contiguity_errors(regions)
  n = regions.size
  (0...n).filter_map do |id|
    cells = (0...n).to_a.product((0...n).to_a).select { |r, c| regions[r][c] == id }
    next "region #{id} is missing" if cells.empty?

    reached = { cells.first => true }
    stack = [cells.first]
    while (r, c = stack.pop)
      [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].each do |nr, nc|
        next unless nr.between?(0, n - 1) && nc.between?(0, n - 1)
        next if regions[nr][nc] != id || reached[[nr, nc]]

        reached[[nr, nc]] = true
        stack << [nr, nc]
      end
    end
    "region #{id} is not contiguous" unless reached.size == cells.size
  end
end

def touching?(a, b)
  (a[0] - b[0]).abs <= 1 && (a[1] - b[1]).abs <= 1
end

def solution_errors(regions, solution)
  n = regions.size
  shaped = solution.is_a?(Array) && solution.size == n && solution.all? do |cell|
    cell.is_a?(Array) && cell.size == 2 && cell.all? { |v| v.is_a?(Integer) && v.between?(0, n - 1) }
  end
  return ["solution is not #{n} in-bounds [row, col] pairs"] unless shaped

  errors = []
  errors << "solution repeats a row" unless solution.map(&:first).uniq.size == n
  errors << "solution repeats a column" unless solution.map(&:last).uniq.size == n
  errors << "solution repeats a region" unless solution.map { |r, c| regions[r][c] }.uniq.size == n
  errors << "solution has touching cats" if solution.combination(2).any? { |a, b| touching?(a, b) }
  errors
end

# Exhaustive search, one cat per region (smallest region first). Returns every
# solution up to `limit`, each as a sorted list of [row, col].
def solve(regions, limit: 2)
  n = regions.size
  cells = Array.new(n) { [] }
  n.times { |r| n.times { |c| cells[regions[r][c]] << [r, c] } }
  cells.sort_by!(&:size)

  solutions = []
  cats = []
  search = lambda do |i|
    if i == n
      solutions << cats.sort
      next
    end

    cells[i].each do |cell|
      next if cats.any? { |cat| cat[0] == cell[0] || cat[1] == cell[1] || touching?(cat, cell) }

      cats.push(cell)
      search.call(i + 1)
      cats.pop
      break if solutions.size >= limit
    end
  end
  search.call(0)
  solutions
end

def level_errors(level)
  errors = []
  errors << "difficulty #{level['difficulty'].inspect} is invalid" unless DIFFICULTIES.include?(level["difficulty"])
  errors << "id is not a non-empty string" unless level["id"].is_a?(String) && !level["id"].empty?

  shape = dimension_errors(level)
  return errors + shape unless shape.empty?

  regions = level["regions"]
  errors.concat(contiguity_errors(regions))
  rules = solution_errors(regions, level["solution"])
  errors.concat(rules)

  found = solve(regions)
  if found.size != 1
    errors << "expected exactly 1 solution, found #{found.empty? ? 0 : '2 or more'}"
  elsif rules.empty? && found.first != level["solution"].sort
    errors << "stored solution differs from the solver's solution"
  end
  errors
end

path = ARGV[0] || File.expand_path("../public/levels.json", __dir__)
levels = JSON.parse(File.read(path)).fetch("levels")
abort "FAIL: no levels in #{path}" if !levels.is_a?(Array) || levels.empty?

failed = 0
levels.each do |level|
  errors = level_errors(level)
  failed += 1 unless errors.empty?
  status = errors.empty? ? "PASS" : "FAIL: #{errors.join('; ')}"
  puts "#{level['id']}  #{level['difficulty'].to_s.ljust(6)}  #{status}"
end

duplicate_ids = levels.map { |l| l["id"] }.tally.select { |_, count| count > 1 }.keys
puts "FAIL: duplicate ids: #{duplicate_ids.join(', ')}" unless duplicate_ids.empty?

puts
levels.group_by { |l| [l["size"], l["difficulty"]] }.each do |(size, difficulty), group|
  puts "#{size}x#{size} #{difficulty}: #{group.size}"
end
puts "#{levels.size - failed}/#{levels.size} puzzles passed"
exit(failed.zero? && duplicate_ids.empty? ? 0 : 1)
