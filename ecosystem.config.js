module.exports = {
  apps: [{
    name: 'vehicle-dashboard',
    script: 'server.js',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    env: {
      NODE_ENV: 'development',
      UDP_PORT: 8089,
      WS_PORT: 3000,
      SIMULATE: 'true',
      TCP_HOST: '121.40.151.77',
      TCP_PORT: 8090,
      TCP_USERNAME: 'crrccrrccrrc',
      TCP_PASSWORD: '01234567890123456789'
    },
    env_production: {
      NODE_ENV: 'production',
      UDP_PORT: 8089,
      WS_PORT: 3000,
      SIMULATE: 'false',
      TCP_HOST: '121.40.151.77',
      TCP_PORT: 8090,
      TCP_USERNAME: 'crrccrrccrrc',
      TCP_PASSWORD: '01234567890123456789'
    }
  }]
};
