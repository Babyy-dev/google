import { GoogleAdsApi, Customer } from 'google-ads-api';

// Google Ads API Configuration
interface GoogleAdsConfig {
  client_id: string;
  client_secret: string;
  developer_token: string;
  refresh_token?: string;
  access_token?: string;
}

// Click Fraud Detection Types
export interface ClickData {
  date: string;
  hour: number;
  clicks: number;
  impressions: number;
  cost: number;
  conversions: number;
  device: string;
  geo_target: string;
  ip_address?: string; // Note: IP addresses are not directly available in Google Ads API
}

export interface SearchTermData {
  search_term: string;
  clicks: number;
  impressions: number;
  cost: number;
  conversions: number;
  match_type: string;
  keyword: string;
  ad_group: string;
  campaign: string;
}

export interface FraudAlert {
  type: 'ip_fraud' | 'budget_burn' | 'bot_pattern' | 'geo_anomaly';
  severity: 'low' | 'medium' | 'high';
  message: string;
  data: any;
  timestamp: Date;
}

class GoogleAdsService {
  private client: GoogleAdsApi;
  private customer: Customer | null = null;

  constructor(config: GoogleAdsConfig) {
    this.client = new GoogleAdsApi({
      client_id: config.client_id,
      client_secret: config.client_secret,
      developer_token: config.developer_token,
    });
  }

  /**
   * Initialize customer connection
   */
  async connectCustomer(customerId: string, refreshToken: string): Promise<void> {
    try {
      this.customer = this.client.Customer({
        customer_id: customerId,
        refresh_token: refreshToken,
      });
      
      // Test connection
      await this.customer.query(`
        SELECT customer.id, customer.descriptive_name, customer.currency_code 
        FROM customer 
        LIMIT 1
      `);
      
      console.log(`✅ Connected to Google Ads account: ${customerId}`);
    } catch (error) {
      console.error('❌ Failed to connect to Google Ads:', error);
      throw error;
    }
  }

  /**
   * Get click performance data for fraud detection
   */
  async getClickPerformanceData(dateRange: string = 'LAST_7_DAYS'): Promise<ClickData[]> {
    if (!this.customer) {
      throw new Error('Customer not connected. Call connectCustomer() first.');
    }

    try {
      const query = `
        SELECT 
          segments.date,
          segments.hour,
          segments.device,
          campaign.name,
          ad_group.name,
          geographic_view.country_criterion_id,
          geographic_view.location_type,
          metrics.clicks,
          metrics.impressions,
          metrics.cost_micros,
          metrics.conversions
        FROM geographic_view
        WHERE segments.date DURING ${dateRange}
        ORDER BY segments.date DESC, segments.hour DESC
      `;

      const results = await this.customer.query(query);
      
      return results.map((row: any) => ({
        date: row.segments.date,
        hour: row.segments.hour || 0,
        clicks: row.metrics.clicks || 0,
        impressions: row.metrics.impressions || 0,
        cost: (row.metrics.cost_micros || 0) / 1000000, // Convert micros to currency
        conversions: row.metrics.conversions || 0,
        device: row.segments.device || 'UNKNOWN',
        geo_target: row.geographic_view.country_criterion_id || 'UNKNOWN',
      }));
    } catch (error) {
      console.error('❌ Failed to fetch click performance data:', error);
      throw error;
    }
  }

  /**
   * Get search terms data for negative keyword automation
   */
  async getSearchTermsData(dateRange: string = 'LAST_30_DAYS'): Promise<SearchTermData[]> {
    if (!this.customer) {
      throw new Error('Customer not connected. Call connectCustomer() first.');
    }

    try {
      const query = `
        SELECT 
          search_term_view.search_term,
          search_term_view.status,
          campaign.name,
          ad_group.name,
          ad_group_criterion.keyword.text,
          ad_group_criterion.keyword.match_type,
          metrics.clicks,
          metrics.impressions,
          metrics.cost_micros,
          metrics.conversions,
          metrics.conversions_value
        FROM search_term_view
        WHERE segments.date DURING ${dateRange}
          AND search_term_view.status = 'NONE'
        ORDER BY metrics.clicks DESC
      `;

      const results = await this.customer.query(query);
      
      return results.map((row: any) => ({
        search_term: row.search_term_view.search_term || '',
        clicks: row.metrics.clicks || 0,
        impressions: row.metrics.impressions || 0,
        cost: (row.metrics.cost_micros || 0) / 1000000,
        conversions: row.metrics.conversions || 0,
        match_type: row.ad_group_criterion.keyword.match_type || 'UNKNOWN',
        keyword: row.ad_group_criterion.keyword.text || '',
        ad_group: row.ad_group.name || '',
        campaign: row.campaign.name || '',
      }));
    } catch (error) {
      console.error('❌ Failed to fetch search terms data:', error);
      throw error;
    }
  }

  /**
   * Get campaign budget and spend data for budget burn detection
   */
  async getBudgetData(): Promise<any[]> {
    if (!this.customer) {
      throw new Error('Customer not connected. Call connectCustomer() first.');
    }

    try {
      const query = `
        SELECT 
          campaign.name,
          campaign.status,
          campaign_budget.amount_micros,
          campaign_budget.delivery_method,
          metrics.cost_micros,
          metrics.clicks,
          metrics.impressions,
          segments.date
        FROM campaign
        WHERE segments.date = TODAY
          AND campaign.status = 'ENABLED'
        ORDER BY metrics.cost_micros DESC
      `;

      const results = await this.customer.query(query);
      
      return results.map((row: any) => ({
        campaign_name: row.campaign.name,
        daily_budget: (row.campaign_budget.amount_micros || 0) / 1000000,
        current_spend: (row.metrics.cost_micros || 0) / 1000000,
        clicks: row.metrics.clicks || 0,
        impressions: row.metrics.impressions || 0,
        burn_rate: ((row.metrics.cost_micros || 0) / (row.campaign_budget.amount_micros || 1)) * 100,
        date: row.segments.date,
      }));
    } catch (error) {
      console.error('❌ Failed to fetch budget data:', error);
      throw error;
    }
  }

  /**
   * Add negative keywords to an ad group
   */
  async addNegativeKeywords(
    adGroupId: string, 
    keywords: string[], 
    matchType: 'EXACT' | 'PHRASE' | 'BROAD' = 'PHRASE'
  ): Promise<boolean> {
    if (!this.customer) {
      throw new Error('Customer not connected. Call connectCustomer() first.');
    }

    try {
      const operations = keywords.map(keyword => ({
        create: {
          ad_group: `customers/${this.customer!.credentials.customer_id}/adGroups/${adGroupId}`,
          keyword: {
            text: keyword,
            match_type: matchType,
          },
          type: 'NEGATIVE',
        },
      }));

      const response = await this.customer.adGroupCriteria.mutate(operations);
      
      console.log(`✅ Added ${keywords.length} negative keywords to ad group ${adGroupId}`);
      return true;
    } catch (error) {
      console.error('❌ Failed to add negative keywords:', error);
      throw error;
    }
  }

  /**
   * Analyze click patterns for fraud detection
   */
  analyzeClickFraud(clickData: ClickData[]): FraudAlert[] {
    const alerts: FraudAlert[] = [];

    // Group clicks by hour and geo
    const hourlyClicks = new Map<string, number>();
    const geoClicks = new Map<string, number>();
    
    clickData.forEach(data => {
      const hourKey = `${data.date}-${data.hour}`;
      hourlyClicks.set(hourKey, (hourlyClicks.get(hourKey) || 0) + data.clicks);
      geoClicks.set(data.geo_target, (geoClicks.get(data.geo_target) || 0) + data.clicks);
    });

    // Detect unusual hourly patterns
    const avgHourlyClicks = Array.from(hourlyClicks.values()).reduce((a, b) => a + b, 0) / hourlyClicks.size;
    for (const [hour, clicks] of hourlyClicks) {
      if (clicks > avgHourlyClicks * 3) { // 3x above average
        alerts.push({
          type: 'bot_pattern',
          severity: 'high',
          message: `Unusual click spike detected at ${hour}: ${clicks} clicks (${Math.round(clicks/avgHourlyClicks)}x above average)`,
          data: { hour, clicks, average: avgHourlyClicks },
          timestamp: new Date(),
        });
      }
    }

    // Detect budget burn patterns
    const totalCost = clickData.reduce((sum, data) => sum + data.cost, 0);
    const totalClicks = clickData.reduce((sum, data) => sum + data.clicks, 0);
    const avgCPC = totalCost / totalClicks;
    
    clickData.forEach(data => {
      const cpc = data.cost / data.clicks;
      if (cpc > avgCPC * 2 && data.conversions === 0) {
        alerts.push({
          type: 'budget_burn',
          severity: 'medium',
          message: `High CPC with no conversions detected: $${cpc.toFixed(2)} CPC on ${data.date}`,
          data: { date: data.date, cpc, clicks: data.clicks, conversions: data.conversions },
          timestamp: new Date(),
        });
      }
    });

    return alerts;
  }

  /**
   * Analyze search terms for negative keyword suggestions
   */
  analyzeSearchTerms(searchTerms: SearchTermData[]): string[] {
    const badKeywords: string[] = [];
    
    // Common negative keyword patterns
    const negativePatterns = [
      /\b(free|cheap|discount|sale|coupon|promo)\b/i,
      /\b(job|career|hiring|employment)\b/i,
      /\b(diy|how to|tutorial|guide)\b/i,
      /\b(review|reviews|rating|compare)\b/i,
      /\b(used|second hand|refurbished)\b/i,
    ];

    searchTerms.forEach(term => {
      // Check for low performance
      const ctr = term.clicks / term.impressions;
      const conversionRate = term.conversions / term.clicks;
      
      if (ctr < 0.01 || conversionRate < 0.01) {
        // Check against negative patterns
        for (const pattern of negativePatterns) {
          if (pattern.test(term.search_term)) {
            badKeywords.push(term.search_term);
            break;
          }
        }
      }
    });

    return [...new Set(badKeywords)]; // Remove duplicates
  }
}

export default GoogleAdsService;