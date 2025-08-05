const puppeteer = require('puppeteer');
const fs = require('fs');

(async () => {
  console.log("🔗 Launching browser...");

  const browser = await puppeteer.launch({
    headless: true,
    args: [
      '--no-sandbox', 
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--disable-web-security',
      '--disable-features=VizDisplayCompositor',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--disable-extensions',
      '--disable-default-apps',
      '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    ]
  });

  const page = await browser.newPage();
  
  await page.setViewport({ width: 1366, height: 768 });
  await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');

  // Set reasonable timeouts
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(30000);

  // Load cookies
  try {
    const cookies = JSON.parse(fs.readFileSync('cookies.json', 'utf8'));
    await page.setCookie(...cookies);
    console.log("✅ Cookies loaded.");
  } catch {
    console.log("⚠ No cookies found. Login may be required.");
  }

  const groupURL = 'https://www.facebook.com/groups/websworld/';
  console.log("🌐 Navigating to group...");
  
  try {
    await page.goto(groupURL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    console.log("✅ Page loaded");
  } catch (error) {
    console.log("❌ Failed to load page:", error.message);
    await browser.close();
    return;
  }

  await new Promise(resolve => setTimeout(resolve, 8000));

  const collected = new Set();
  const posts = [];

  // Format date as DD-MM-YYYY
  function formatDateTime(timeString, currentDate = new Date()) {
    if (!timeString || timeString === 'No datetime found') {
      return 'No datetime found';
    }

    timeString = timeString.trim().toLowerCase();
    
    if (timeString.includes('just now') || timeString === 'now') {
      return formatDate(currentDate);
    }
    
    if (timeString.includes('yesterday')) {
      const yesterday = new Date(currentDate);
      yesterday.setDate(yesterday.getDate() - 1);
      return formatDate(yesterday);
    }
    
    const timeMatch = timeString.match(/(\d+)\s*(second|minute|hour|day|week|month|year|s|m|h|d|w|y)/i);
    
    if (timeMatch) {
      const value = parseInt(timeMatch[1]);
      const unit = timeMatch[2].toLowerCase();
      const date = new Date(currentDate);
      
      switch(unit) {
        case 's': case 'second': date.setSeconds(date.getSeconds() - value); break;
        case 'm': case 'minute': date.setMinutes(date.getMinutes() - value); break;
        case 'h': case 'hour': date.setHours(date.getHours() - value); break;
        case 'd': case 'day': date.setDate(date.getDate() - value); break;
        case 'w': case 'week': date.setDate(date.getDate() - (value * 7)); break;
        case 'month': date.setMonth(date.getMonth() - value); break;
        case 'y': case 'year': date.setFullYear(date.getFullYear() - value); break;
      }
      
      return formatDate(date);
    }
    
    try {
      const date = new Date(timeString);
      if (!isNaN(date.getTime())) {
        return formatDate(date);
      }
    } catch (e) {}
    
    return timeString;
  }

  function formatDate(date) {
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}-${month}-${year}`;
  }

  async function extractPosts() {
    console.log("🔍 Extracting posts with stable image detection...");
    
    try {
      // Check if page is still alive
      if (page.isClosed()) {
        console.log("❌ Page is closed, cannot extract");
        return 0;
      }

      // Gentle image loading approach
      await page.evaluate(() => {
        // Simple scroll to trigger lazy loading
        window.scrollBy(0, 300);
        
        // Force load data-src images without complex operations
        const lazyImages = document.querySelectorAll('img[data-src]');
        lazyImages.forEach(img => {
          const dataSrc = img.getAttribute('data-src');
          if (dataSrc && !img.src.includes('data:image')) {
            img.src = dataSrc;
          }
        });
      });
      
      await new Promise(resolve => setTimeout(resolve, 3000));

      const newPosts = await page.evaluate(() => {
        console.log("🔍 Starting stable post extraction...");
        
        // Simplified selector approach
        const postSelectors = [
          'div[data-pagelet^="FeedUnit"]',
          '[role="article"]',
          'div[data-testid="fbfeed_story"]',
          '.userContentWrapper',
          'div[data-ft]'
        ];

        let postContainers = [];
        
        for (const selector of postSelectors) {
          const containers = document.querySelectorAll(selector);
          if (containers.length > 0) {
            postContainers = Array.from(containers);
            console.log(`Found ${containers.length} posts with selector: ${selector}`);
            break;
          }
        }

        // Fallback to divs with substantial content
        if (postContainers.length === 0) {
          const allDivs = document.querySelectorAll('div');
          postContainers = Array.from(allDivs).filter(div => {
            const text = div.innerText || '';
            return text.length > 100 && 
                   text.length < 5000 && 
                   text.split('\n').length > 3 &&
                   !text.match(/^(Home|Groups|Pages|Menu)$/i);
          }).slice(0, 50);
          
          console.log(`Fallback found ${postContainers.length} potential posts`);
        }

        const extracted = [];

        postContainers.forEach((container, index) => {
          try {
            // Simple text extraction
            let postDescription = '';
            
            const textSelectors = [
              'div[data-testid="post_message"]',
              'div[dir="auto"]',
              'span[dir="auto"]',
              '.userContent'
            ];
            
            for (const selector of textSelectors) {
              const element = container.querySelector(selector);
              if (element) {
                const text = element.innerText || element.textContent || '';
                if (text.trim().length > 20) {
                  postDescription = text.trim();
                  break;
                }
              }
            }
            
            if (!postDescription) {
              const containerText = container.innerText || '';
              const lines = containerText.split('\n').filter(line => {
                const trimmed = line.trim();
                return trimmed.length > 20 && 
                       !trimmed.match(/^(Like|Comment|Share)$/i);
              });
              
              if (lines.length > 0) {
                postDescription = lines.slice(0, 3).join(' ').trim();
              }
            }

            if (!postDescription || postDescription.length < 20) {
              return;
            }

            // Simplified but effective image extraction
            const imageLinks = new Set();
            
            // Check all images in container
            const images = container.querySelectorAll('img');
            images.forEach(img => {
              const sources = [
                img.src,
                img.getAttribute('data-src'),
                img.getAttribute('data-original')
              ].filter(Boolean);
              
              sources.forEach(src => {
                if (src && 
                    src.length > 50 &&
                    (src.includes('scontent') || src.includes('fbcdn')) &&
                    !src.includes('profile') &&
                    !src.includes('emoji') &&
                    !src.includes('static')) {
                  
                  try {
                    const url = new URL(src);
                    const cleanUrl = `${url.origin}${url.pathname}`;
                    imageLinks.add(cleanUrl);
                  } catch (e) {
                    imageLinks.add(src);
                  }
                }
              });
            });

            // Check background images
            const bgElements = container.querySelectorAll('div[style*="background-image"]');
            bgElements.forEach(div => {
              const style = div.getAttribute('style') || '';
              const urlMatch = style.match(/background-image:\s*url\(["']?([^"')]+)["']?\)/);
              if (urlMatch && urlMatch[1] && urlMatch[1].includes('scontent')) {
                imageLinks.add(urlMatch[1]);
              }
            });

            const uniqueImages = Array.from(imageLinks).slice(0, 5);

            // Simple link extraction
            let postLink = '';
            const linkElement = container.querySelector('a[href*="/posts/"], a[href*="/permalink/"]');
            if (linkElement && linkElement.href) {
              postLink = linkElement.href.split('?')[0];
            }

            // Simple datetime extraction
            let postedDatetime = '';
            const timeElement = container.querySelector('time');
            if (timeElement) {
              postedDatetime = timeElement.getAttribute('datetime') || 
                             timeElement.innerText || 
                             timeElement.textContent;
            }
            
            if (!postedDatetime) {
              const allText = container.innerText || '';
              const timeMatch = allText.match(/\b(\d+[smhdwy]|just now|yesterday|\d+\s+(hour|day|week)s?\s+ago)\b/i);
              if (timeMatch) {
                postedDatetime = timeMatch[0];
              }
            }

            // Create image object
            const imageObject = {};
            uniqueImages.forEach((link, idx) => {
              imageObject[`Image link ${idx + 1}`] = link;
            });

            const postData = {
              Post_description: postDescription.slice(0, 1000),
              Image_links: uniqueImages,
              Image_object: imageObject,
              Post_link: postLink || 'No link found',
              Posted_datetime: postedDatetime || 'No datetime found'
            };

            extracted.push(postData);
            
          } catch (err) {
            console.log(`❌ Error in container ${index + 1}:`, err.message);
          }
        });

        console.log(`Found ${extracted.length} posts in this extraction`);
        return extracted;
      });

      // Process posts
      let newPostsAdded = 0;
      for (const postData of newPosts) {
        const key = postData.Post_description.toLowerCase().slice(0, 100);
        if (!collected.has(key) && postData.Post_description.length > 20) {
          collected.add(key);
          
          // Format datetime
          postData.Posted_datetime = formatDateTime(postData.Posted_datetime);
          
          posts.push(postData);
          newPostsAdded++;
          console.log(`➕ Post ${posts.length}: "${postData.Post_description.slice(0, 60)}..."`);
          console.log(`   📷 Images: ${postData.Image_links.length} | ⏰ ${postData.Posted_datetime}`);
        }
      }
      
      return newPostsAdded;

    } catch (error) {
      console.log(`❌ Error during extraction: ${error.message}`);
      return 0;
    }
  }

  // Main extraction loop with better error handling
  let scrolls = 0;
  const maxScrolls = 100;
  const targetPosts = 50;
  let consecutiveEmptyScrolls = 0;
  let consecutiveErrors = 0;

  console.log("🚀 Starting stable extraction...");
  console.log(`🎯 Target: ${targetPosts} posts | Date format: DD-MM-YYYY`);

  while (posts.length < targetPosts && scrolls < maxScrolls && consecutiveErrors < 3) {
    try {
      console.log(`\n🔄 Scroll ${scrolls + 1}/${maxScrolls} | Posts: ${posts.length}/${targetPosts}`);
      
      const newPostsCount = await extractPosts();
      
      if (newPostsCount === 0) {
        consecutiveEmptyScrolls++;
        if (consecutiveEmptyScrolls >= 10) {
          console.log("⚠️ No new posts found in 10 consecutive scrolls. Ending.");
          break;
        }
      } else {
        consecutiveEmptyScrolls = 0;
        consecutiveErrors = 0; // Reset error count on success
      }
      
      // Simple, safe scrolling
      if (posts.length < targetPosts) {
        await page.evaluate(() => {
          window.scrollBy(0, window.innerHeight * 0.7);
        });
        await new Promise(resolve => setTimeout(resolve, 4000));
      }
      
      scrolls++;
      
    } catch (error) {
      console.log(`❌ Error in main loop: ${error.message}`);
      consecutiveErrors++;
      
      if (consecutiveErrors >= 3) {
        console.log("❌ Too many consecutive errors. Stopping extraction.");
        break;
      }
      
      // Wait longer on error
      await new Promise(resolve => setTimeout(resolve, 8000));
    }
  }

  console.log(`\n🎉 Extraction completed! Found ${posts.length} posts in ${scrolls} scrolls.`);

  if (posts.length > 0) {
    const finalData = {};
    posts.slice(0, targetPosts).forEach((post, index) => {
      finalData[index + 1] = {
        Post_description: post.Post_description,
        ...post.Image_object,
        "Post link": post.Post_link,
        "Posted datetime": post.Posted_datetime
      };
    });

    fs.writeFileSync('posts.json', JSON.stringify(finalData, null, 2), 'utf8');
    console.log("💾 Data saved to posts.json");
    
    const postsWithImages = posts.filter(p => p.Image_links.length > 0).length;
    const postsWithDatetime = posts.filter(p => p.Posted_datetime !== 'No datetime found').length;
    const totalImages = posts.reduce((sum, p) => sum + p.Image_links.length, 0);
    
    console.log(`\n📈 Final Statistics:`);
    console.log(`   📝 Total posts: ${posts.length}`);
    console.log(`   📷 Posts with images: ${postsWithImages} (${((postsWithImages/posts.length)*100).toFixed(1)}%)`);
    console.log(`   🖼️  Total images: ${totalImages}`);
    console.log(`   ⏰ Posts with datetime: ${postsWithDatetime} (${((postsWithDatetime/posts.length)*100).toFixed(1)}%)`);
    console.log(`   📅 Date format: DD-MM-YYYY`);
    
  } else {
    console.log("\n❌ No posts extracted. Please check your cookies and group access.");
  }

  try {
    await browser.close();
    console.log("🔒 Browser closed successfully.");
  } catch (error) {
    console.log("⚠️ Browser close error (can be ignored):", error.message);
  }
})();
