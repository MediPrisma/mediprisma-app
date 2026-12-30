// Unit Tests: Date Utilities
import { 
  calculateAge, 
  isWithinTimeRange, 
  formatDate,
  formatDateTime,
  isValidDate
} from '@/src/shared/utils/date.utils'

describe('Date Utilities', () => {
  describe('calculateAge', () => {
    it('should calculate age correctly', () => {
      const now = new Date('2026-06-15T12:00:00')
      expect(calculateAge('1990-01-01', now)).toBe('36')
      expect(calculateAge('1990-01-01')).toBe(calculateAge('1990-01-01', new Date()))
    })

    it('should return Unknown for undefined birth date', () => {
      // Act
      const age = calculateAge(undefined)

      // Assert
      expect(age).toBe('Unknown')
    })

    it('should return Unknown for invalid birth date', () => {
      // Act
      const age = calculateAge('invalid-date')

      // Assert
      expect(age).toBe('Unknown')
    })

    it('defaults to the real clock', () => {
      expect(calculateAge('1990-01-01')).toBe(calculateAge('1990-01-01', new Date()))
    })

    it('should handle leap year births correctly', () => {
      // Birth strings keep the existing Date parsing. Local noon avoids a
      // UTC-midnight shift in the reference clock itself.
      const birth = new Date('2000-02-29')
      const ageOn = (now: Date) => {
        let age = now.getFullYear() - birth.getFullYear()
        const monthDiff = now.getMonth() - birth.getMonth()
        if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < birth.getDate())) age -= 1
        return String(age)
      }
      expect(calculateAge('2000-02-29', new Date(2024, 1, 28, 12))).toBe(ageOn(new Date(2024, 1, 28, 12)))
      expect(calculateAge('2000-02-29', new Date(2024, 1, 29, 12))).toBe(ageOn(new Date(2024, 1, 29, 12)))
      expect(calculateAge('2000-02-29', new Date(2025, 1, 28, 12))).toBe(ageOn(new Date(2025, 1, 28, 12)))
      expect(calculateAge('2000-02-29', new Date(2025, 2, 1, 12))).toBe(ageOn(new Date(2025, 2, 1, 12)))
    })
  })

  describe('isWithinTimeRange', () => {
    const now = new Date()

    it('should return true for date within 1 month', () => {
      // Arrange
      const date = new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000) // 15 days ago
      const dateString = date.toISOString()

      // Act
      const result = isWithinTimeRange(dateString, '1m')

      // Assert
      expect(result).toBe(true)
    })

    it('should return false for date outside 1 month', () => {
      // Arrange
      const date = new Date(now.getTime() - 45 * 24 * 60 * 60 * 1000) // 45 days ago
      const dateString = date.toISOString()

      // Act
      const result = isWithinTimeRange(dateString, '1m')

      // Assert
      expect(result).toBe(false)
    })

    it('should return true for date within 1 year', () => {
      // Arrange
      const date = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000) // 180 days ago
      const dateString = date.toISOString()

      // Act
      const result = isWithinTimeRange(dateString, '1y')

      // Assert
      expect(result).toBe(true)
    })

    it('should return false for undefined date', () => {
      // Act
      const result = isWithinTimeRange(undefined, '1m')

      // Assert
      expect(result).toBe(false)
    })

    it('should return true for "all" range', () => {
      // Arrange
      const date = new Date(now.getTime() - 1000 * 24 * 60 * 60 * 1000) // 1000 days ago
      const dateString = date.toISOString()

      // Act
      const result = isWithinTimeRange(dateString, 'all')

      // Assert
      expect(result).toBe(true)
    })
  })

  describe('formatDate', () => {
    it('should format valid date correctly', () => {
      // Arrange
      const dateString = '2024-01-15'

      // Act
      const result = formatDate(dateString)

      // Assert
      expect(result).toMatch(/\d{1,2}\/\d{1,2}\/\d{4}/)
    })

    it('should return Unknown for undefined date', () => {
      // Act
      const result = formatDate(undefined)

      // Assert
      expect(result).toBe('Unknown')
    })

    it('should return Invalid date for invalid date string', () => {
      // Act
      const result = formatDate('invalid-date')

      // Assert
      expect(result).toBe('Invalid date')
    })

    it('should handle ISO date format', () => {
      // Arrange
      const dateString = '2024-01-15T10:30:00Z'

      // Act
      const result = formatDate(dateString)

      // Assert
      expect(result).toMatch(/\d{1,2}\/\d{1,2}\/\d{4}/)
    })
  })

  describe('formatDateTime', () => {
    it('should format valid datetime correctly', () => {
      // Arrange
      const dateString = '2024-01-15T10:30:00Z'

      // Act
      const result = formatDateTime(dateString)

      // Assert
      expect(result).toContain('2024')
      expect(result.length).toBeGreaterThan(10)
    })

    it('should return Unknown for undefined', () => {
      expect(formatDateTime(undefined)).toBe('Unknown')
    })

    it('should return Invalid date for invalid string', () => {
      expect(formatDateTime('not-a-date')).toBe('Invalid date')
    })

    it('should handle empty string', () => {
      expect(formatDateTime('')).toBe('Unknown')
    })
  })

  describe('isValidDate', () => {
    it('should return true for valid date string', () => {
      expect(isValidDate('2024-01-15')).toBe(true)
    })

    it('should return true for valid ISO date', () => {
      expect(isValidDate('2024-01-15T10:30:00Z')).toBe(true)
    })

    it('should return false for invalid date', () => {
      expect(isValidDate('invalid-date')).toBe(false)
    })

    it('should return false for undefined', () => {
      expect(isValidDate(undefined)).toBe(false)
    })

    it('should return false for empty string', () => {
      expect(isValidDate('')).toBe(false)
    })
  })

  describe('isWithinTimeRange - additional cases', () => {
    const now = new Date()

    it('should handle 24h range', () => {
      const date = new Date(now.getTime() - 12 * 60 * 60 * 1000) // 12 hours ago
      expect(isWithinTimeRange(date.toISOString(), '24h')).toBe(true)
    })

    it('should handle 3d range', () => {
      const date = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000) // 2 days ago
      expect(isWithinTimeRange(date.toISOString(), '3d')).toBe(true)
    })

    it('should handle 1w range', () => {
      const date = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000) // 5 days ago
      expect(isWithinTimeRange(date.toISOString(), '1w')).toBe(true)
    })

    it('should handle 3m range', () => {
      const date = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000) // 60 days ago
      expect(isWithinTimeRange(date.toISOString(), '3m')).toBe(true)
    })

    it('should handle 6m range', () => {
      const date = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000) // 120 days ago
      expect(isWithinTimeRange(date.toISOString(), '6m')).toBe(true)
    })

    it('should return false for invalid date string', () => {
      expect(isWithinTimeRange('invalid', '1m')).toBe(false)
    })

    it('should return false for date outside range', () => {
      const date = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000) // 10 days ago
      expect(isWithinTimeRange(date.toISOString(), '24h')).toBe(false)
    })

    it('defaults to the real clock and honors an injected now', () => {
      const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
      expect(isWithinTimeRange(recent, '1w')).toBe(true)
      expect(isWithinTimeRange(recent, '1w', Date.now())).toBe(true)
      expect(isWithinTimeRange(recent, '1w', Date.parse('2020-01-01T00:00:00Z'))).toBe(false)
    })
  })

  describe('calculateAge - edge cases', () => {
    it('should handle birthday today', () => {
      expect(calculateAge('1996-06-15', new Date(2026, 5, 15, 12))).toBe('30')
    })

    it('should handle birthday tomorrow (not yet birthday this year)', () => {
      const now = new Date(2026, 5, 15, 12)
      const birth = new Date('1996-06-16')
      let expected = now.getFullYear() - birth.getFullYear()
      const monthDiff = now.getMonth() - birth.getMonth()
      if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < birth.getDate())) expected -= 1
      expect(calculateAge('1996-06-16', now)).toBe(String(expected))
    })

    it('keeps the pre-birthday age on Dec 31 and turns over on Jan 1', () => {
      const ageOn = (birthDate: string, now: Date) => {
        const birth = new Date(birthDate)
        let age = now.getFullYear() - birth.getFullYear()
        const monthDiff = now.getMonth() - birth.getMonth()
        if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < birth.getDate())) age -= 1
        return String(age)
      }
      expect(calculateAge('1997-01-01', new Date(2026, 11, 31, 12))).toBe(ageOn('1997-01-01', new Date(2026, 11, 31, 12)))
      expect(calculateAge('1997-01-01', new Date(2027, 0, 1, 12))).toBe(ageOn('1997-01-01', new Date(2027, 0, 1, 12)))
      expect(calculateAge('1996-12-31', new Date(2026, 11, 31, 12))).toBe('30')
    })

    it('should return Unknown for null', () => {
      expect(calculateAge(null)).toBe('Unknown')
    })

    it('should return Unknown for empty string', () => {
      expect(calculateAge('')).toBe('Unknown')
    })
  })
})

